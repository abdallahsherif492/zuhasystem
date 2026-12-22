export type InventoryItem = {
    variant_id: string;
    /** What the person knows it by, for the message. */
    name?: string;
    qty: number;
    track_inventory: boolean;
    current_stock: number;
};

/**
 * Order statuses in which the goods have physically left the shelf.
 *
 * MUST stay in sync with the SQL function `is_stock_out()` in
 * supabase/migrations/20260730_inventory_ledger.sql — the database is the
 * authority that actually moves stock; this copy exists only so the UI can
 * warn about overselling before a save. Compared lower-cased.
 */
export const STOCK_OUT_STATUSES = [
    "prepared",
    "shipped",
    "delivered",
    "collected",
    "hold to redeliver",
    "returning",
];

/**
 * Refuses a manual order (not the store's) for more than is in stock of a
 * product whose switch (track_inventory) is on: the only thing that switch
 * does. Returns true, or throws.
 *
 * This is an oversell guard only. Stock is mutated exclusively by database
 * triggers (see the inventory ledger migration) so that every path — the
 * courier sync, the CSV importer, bulk actions, order edits — moves stock
 * consistently and writes the audit ledger. Nothing in the app deducts or
 * restocks directly anymore.
 */
export async function validateStock(items: InventoryItem[]) {
    // The same piece on its own and inside a bundle is one ask of the shelf.
    const want = new Map<string, number>();
    for (const i of items) if (i.qty > 0) want.set(i.variant_id, (want.get(i.variant_id) || 0) + i.qty);
    for (const item of items) {
        const asked = want.get(item.variant_id) || 0;
        if (item.track_inventory && asked > 0 && item.current_stock < asked) {
            throw new Error(`مفيش مخزون كفاية من ${item.name || "المنتج"}. المتاح ${item.current_stock}، والمطلوب ${asked}.`);
        }
    }
    return true;
}
