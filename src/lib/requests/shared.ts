/**
 * Return / exchange requests («طلبات الاسترجاع», 20261213_order_requests.sql):
 * the words, the rules and the money, shared by the form, the page and the
 * server (api/order-requests). No database calls here.
 */

export type RequestKind = "return" | "exchange" | "complete" | "refund_missing" | "compensation";
export type RequestStatus = "open" | "accepted" | "rejected" | "done";

export const KIND_AR: Record<RequestKind, string> = {
    return: "استرجاع",
    exchange: "استبدال",
    complete: "استكمال قطعة ناقصة",
    refund_missing: "استرداد مبلغ قطعة ناقصة",
    compensation: "تعويض من شركة الشحن",
};
/** What the pieces chosen are, per kind. */
export const ITEMS_LABEL: Record<RequestKind, string> = {
    return: "القطع اللي راجعة",
    exchange: "القطع اللي هتتبدل",
    complete: "القطع الناقصة",
    refund_missing: "القطع الناقصة",
    compensation: "القطع اللي اتكسرت أو ضاعت",
};
export const STATUS_AR: Record<RequestStatus, string> = {
    open: "مستني رد",
    accepted: "اتقبل وشغال",
    rejected: "اترفض",
    done: "خلص",
};

/** Share of a courier's compensation that goes to the warehouse team. */
export const WAREHOUSE_SHARE = 0.1;
/** What the customer is told, by default (the owner can edit each message). */
export const PICKUP_TEXT = "خلال 2–4 أيام عمل";
export const TRANSFER_TEXT = "خلال يومين من وصول المرتجع لينا";
/** Pictures and videos are deleted this long after the request is closed. */
export const MEDIA_KEEP_DAYS = 60;
export const VIDEO_MAX_MB = 25;

export const DELIVERED_STATUSES = new Set(["delivered", "collected", "paid", "completed"]);
/** Statuses of an order the courier has had in hand: a compensation can be asked for on these. */
export const SHIPPED_STATUSES = new Set([...DELIVERED_STATUSES, "shipped", "hold to redeliver", "returning", "returned", "lost", "damaged"]);
/** She has it, or may have it already (`unsure` in eligibility): the return and exchange kinds are open. */
export const RETURNABLE_STATUSES = new Set([...DELIVERED_STATUSES, "shipped"]);
/** The kinds that need the order delivered (the customer has it). */
export const CUSTOMER_KINDS: RequestKind[] = ["return", "exchange", "complete", "refund_missing"];

export interface RequestItem { order_item_id: string; variant_id: string | null; name: string; qty: number; price: number; cost: number }
export interface ReplacementItem { variant_id: string; name: string; qty: number; price: number; cost: number }
export interface RequestMedia { type: "image" | "video"; path?: string; wa_media_id?: string; mime?: string; size?: number }

export interface Decision {
    shipping_payer: "company" | "customer" | null;
    shipping_fee: number;
    refund_method: "courier" | "transfer" | null;
    /** What she gets back (return, a cheaper exchange, a missing piece's refund). */
    refund_amount: number;
    /** What the courier collects from her (a dearer exchange, a completion). */
    collect: number;
    /** The missing piece is still on our shelf (a packing mistake). */
    still_have: boolean;
    note: string;
    message: string;
    send_message: boolean;
    treasury?: string;
    sent_via?: "text" | "template" | null;
}

export interface OrderRequest {
    id: string;
    business_id: string;
    order_id: string;
    kind: RequestKind;
    status: RequestStatus;
    items: RequestItem[];
    replacement: ReplacementItem[];
    items_value: number;
    details: string | null;
    media: RequestMedia[];
    wallet: string | null;
    customer_name: string | null;
    customer_phone: string | null;
    delivered_at: string | null;
    created_by: string;
    created_at: string;
    decided_by: string | null;
    decided_at: string | null;
    decision: Decision | null;
    new_order_id: string | null;
    courier_code: string | null;
    courier_error: string | null;
    refund_due: number | null;
    refunded_at: string | null;
    refund_treasury: string | null;
    received_at: string | null;
    received_by: string | null;
    received_intact: boolean | null;
    closed_at: string | null;
    participants: string[];
    last_message_at: string | null;
    last_message_by: string | null;
}

export interface RequestMessage {
    id: string;
    request_id: string;
    author: string;
    kind: "message" | "event";
    body: string | null;
    media: RequestMedia[];
    created_at: string;
}

const DAY = 86_400_000;
export const round = (n: number) => Math.round(Number(n) || 0);
export const egp = (n: number) => `${round(n).toLocaleString("en-US")} جنيه`;

/** The order's printed number: its ref_code, else the first 8 of its id. */
export const orderRefOf = (o: { id: string; ref_code?: string | null }) => o.ref_code || o.id.slice(0, 8);

/** The ref of the order a request makes: re-<original>, re-<original>-2 for the second, … */
export const requestRef = (originalId: string, earlier: number) => `re-${originalId.slice(0, 8)}${earlier > 0 ? `-${earlier + 1}` : ""}`;

/**
 * Which requests this order can take, and since when it was delivered. No time
 * limit (the owner's choice, 2026-12-21): a delivered order takes every kind,
 * however long ago. One still «Shipped» takes them too: an order stays Shipped
 * here until the courier's money comes in, days after the customer got it
 * (`unsure`: whoever asks says she did). One that is coming back, or that the
 * courier could not hand over, takes only a compensation.
 */
export function eligibility(o: { status: string | null; status_changed_at?: string | null; created_at: string }, now = Date.now()): { ok: boolean; days: number | null; kinds: RequestKind[]; delivered: boolean; unsure?: boolean; why?: string } {
    const st = String(o.status || "").toLowerCase().trim();
    const delivered = DELIVERED_STATUSES.has(st);
    const at = Date.parse(o.status_changed_at || o.created_at);
    const days = Number.isFinite(at) ? Math.max(0, Math.floor((now - at) / DAY)) : null;
    if (delivered) return { ok: true, days, delivered, kinds: [...CUSTOMER_KINDS, "compensation"] };
    if (st === "shipped") return { ok: true, days, delivered, unsure: true, kinds: [...CUSTOMER_KINDS, "compensation"] };
    if (SHIPPED_STATUSES.has(st)) return { ok: true, days, delivered, kinds: ["compensation"] };
    return { ok: false, days: null, delivered, kinds: [], why: "الاسترجاع والاستبدال بيتقدموا على أوردر اتسلم، والتعويض على أوردر اتشحن." };
}

/** What she paid for one piece: its price less its share of the order's discount. */
export function paidPerPiece(price: number, order: { subtotal?: number | null; discount?: number | null }): number {
    const sub = Number(order.subtotal) || 0, disc = Number(order.discount) || 0;
    const share = sub > 0 && disc > 0 ? Math.min(1, disc / sub) : 0;
    return Math.round((Number(price) || 0) * (1 - share));
}

export const valueOf = (rows: { qty: number; price: number }[]) => rows.reduce((s, r) => s + (Number(r.qty) || 0) * (Number(r.price) || 0), 0);
export const piecesText = (rows: { qty: number; name: string }[]) => rows.map(r => `${r.name}${r.qty > 1 ? ` ×${r.qty}` : ""}`).join("، ");

/**
 * What accepting means in money, from the owner's choices:
 *  - total: the new order's total (negative: the courier hands her money);
 *  - refund_due: what is transferred to her later (after the parcel is back);
 *  - refund_now: transferred now from a treasury (a missing piece's refund).
 */
export function moneyOf(kind: RequestKind, r: { items_value: number; replacement: ReplacementItem[] }, d: Pick<Decision, "shipping_payer" | "shipping_fee" | "refund_method" | "refund_amount" | "collect">) {
    const fee = d.shipping_payer === "customer" ? Math.max(0, round(d.shipping_fee)) : 0;
    const refund = Math.max(0, round(d.refund_amount));
    const collect = Math.max(0, round(d.collect));
    if (kind === "return") {
        return d.refund_method === "transfer"
            ? { total: 0, refund_due: refund, refund_now: 0, fee }
            : { total: -refund, refund_due: 0, refund_now: 0, fee };
    }
    if (kind === "exchange") {
        if (collect > 0) return { total: collect, refund_due: 0, refund_now: 0, fee };
        if (refund > 0) {
            return d.refund_method === "transfer"
                ? { total: 0, refund_due: refund, refund_now: 0, fee }
                : { total: -refund, refund_due: 0, refund_now: 0, fee };
        }
        return { total: 0, refund_due: 0, refund_now: 0, fee };
    }
    if (kind === "complete") return { total: collect, refund_due: 0, refund_now: 0, fee };
    if (kind === "compensation") return { total: 0, refund_due: refund, refund_now: 0, fee: 0 };
    return { total: -refund, refund_due: 0, refund_now: refund, fee };
}

/** The amounts the accept form starts from. */
export function suggested(kind: RequestKind, r: { items_value: number; replacement: ReplacementItem[] }, payer: "company" | "customer" | null, fee: number) {
    const f = payer === "customer" ? Math.max(0, round(fee)) : 0;
    const v = round(r.items_value);
    if (kind === "return") return { refund_amount: Math.max(0, v - f), collect: 0 };
    if (kind === "exchange") {
        const diff = round(valueOf(r.replacement)) - v + f;
        return diff >= 0 ? { refund_amount: 0, collect: diff } : { refund_amount: -diff, collect: 0 };
    }
    if (kind === "complete") return { refund_amount: 0, collect: f };
    if (kind === "compensation") return { refund_amount: v, collect: 0 };
    return { refund_amount: v, collect: 0 };
}

export const firstName = (name: string | null | undefined) => String(name || "").trim().split(/\s+/)[0] || "";

/** The message to the customer when the request is accepted (the owner can edit it). */
export function acceptMessage(kind: RequestKind, r: Pick<OrderRequest, "items" | "replacement" | "customer_name" | "wallet">, money: { total: number; refund_due: number; refund_now: number; fee: number }, ref: string): string {
    const hi = firstName(r.customer_name) ? `أهلاً ${firstName(r.customer_name)} 🌸\n` : "";
    const items = piecesText(r.items);
    const to = r.wallet ? ` على ${r.wallet}` : "";
    const lines: string[] = [];
    if (kind === "return") {
        lines.push(`تم قبول طلب الاسترجاع ✅ (رقم ${ref.toUpperCase()})`);
        lines.push(`المندوب هيجيلك ${PICKUP_TEXT} يستلم ${items}.`);
        if (money.total < 0) lines.push(`وهيسلمك ${egp(-money.total)}.`);
        if (money.refund_due > 0) lines.push(`وهنحوّلك ${egp(money.refund_due)}${to} ${TRANSFER_TEXT}.`);
    } else if (kind === "exchange") {
        lines.push(`تم قبول طلب الاستبدال ✅ (رقم ${ref.toUpperCase()})`);
        lines.push(`المندوب هيجيلك ${PICKUP_TEXT} ومعاه ${piecesText(r.replacement)}، ويستلم منك ${items}.`);
        if (money.total > 0) lines.push(`هتدفع للمندوب ${egp(money.total)}${money.fee ? " (فرق السعر ومصاريف الشحن)" : " فرق السعر"}.`);
        else if (money.total < 0) lines.push(`والمندوب هيسلمك ${egp(-money.total)} فرق السعر.`);
        else if (money.refund_due > 0) lines.push(`وهنحوّلك ${egp(money.refund_due)} فرق السعر${to} ${TRANSFER_TEXT}.`);
        else lines.push("من غير أي مبلغ إضافي.");
    } else if (kind === "complete") {
        lines.push(`تم قبول طلبك ✅ (رقم ${ref.toUpperCase()})`);
        lines.push(`هنبعتلك ${items} ${PICKUP_TEXT}${money.total > 0 ? `، وهتدفع للمندوب ${egp(money.total)} مصاريف الشحن.` : " من غير أي مصاريف."}`);
    } else {
        lines.push("تم قبول طلبك ✅");
        lines.push(`حوّلنالك ${egp(money.refund_now)}${to} تمن ${items} 🌸`);
    }
    lines.push("ولو محتاج أي حاجة ابعتلنا هنا.");
    return hi + lines.join("\n");
}

export function rejectMessage(kind: RequestKind, r: Pick<OrderRequest, "customer_name">, orderRef: string, reason: string): string {
    const hi = firstName(r.customer_name) ? `أهلاً ${firstName(r.customer_name)} 🌸\n` : "";
    return `${hi}راجعنا طلب ${KIND_AR[kind]} على أوردرك رقم ${orderRef.toUpperCase()}، وللأسف مش هنقدر ننفذه.${reason.trim() ? `\n${reason.trim()}` : ""}\nلو عندك أي استفسار ابعتلنا هنا.`;
}

/** One line for the template («order_request_update»), when the 24-hour window is closed. */
export const oneLine = (text: string) => text.replace(/^أهلاً[^\n]*\n/, "").replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim().slice(0, 900);

/** Whether this person has something unread on this request. */
export function isUnread(r: Pick<OrderRequest, "last_message_at" | "last_message_by" | "participants">, me: string, owner: boolean, readAt: string | null | undefined): boolean {
    if (!r.last_message_at || (r.last_message_by || "").toLowerCase() === me) return false;
    if (!owner && !(r.participants || []).includes(me)) return false;
    return !readAt || Date.parse(readAt) < Date.parse(r.last_message_at);
}
