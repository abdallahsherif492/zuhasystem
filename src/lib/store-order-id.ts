import { createHash } from "crypto";

/**
 * The id a store's order gets here, always the same for the same order. Two
 * webhooks for one order at the same moment then ask for the same primary key,
 * and the database refuses the second (23505). Looking for the order first is
 * not enough: both look before either has written.
 */
export function storeOrderId(store: "shopify" | "easyorders", businessId: string, externalId: string): string {
    const h = createHash("sha256").update(`${store}:${businessId}:${externalId}`).digest("hex");
    const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The insert was refused because that order is already saved. */
export const isSameOrder = (e: { code?: string; message?: string } | null | undefined) =>
    e?.code === "23505" && /orders_pkey/.test(e.message || "");

/** The same for its lines, whose ids are fixed the same way (the order's own id and the line's place in it). */
export const isSameLines = (e: { code?: string; message?: string } | null | undefined) =>
    e?.code === "23505" && /order_items_pkey/.test(e.message || "");
