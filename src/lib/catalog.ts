import { supabase } from "@/lib/supabase";
import { loadBundles, type Bundle } from "@/lib/bundles";

/**
 * The products with their options, for the order pages. Each of them read
 * the whole catalogue (~190 KB) every time one opened; now one read serves
 * them all for 3 minutes. The pages that change products or stock clear it
 * (BusinessContext does, on opening or leaving them), and a page that sells
 * from the stock number asks for a fresh read. A failed read is not kept.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const KEEP_MS = 3 * 60_000;
const COLS = "id, name, description, archived, image_url, vendor, variants(id, product_id, title, sku, sale_price, cost_price, track_inventory, stock_qty, archived)";
type Kept<T> = Map<string, { at: number; read: Promise<T[]> }>;
const catalogs: Kept<any> = new Map();
const names: Kept<{ id: string; name: string; description: string | null }> = new Map();
const bundleLists: Kept<Bundle> = new Map();

function once<T>(kept: Kept<T>, key: string, ms: number, fresh: boolean, read: () => PromiseLike<{ data: unknown; error: any }>): Promise<T[]> {
    const hit = kept.get(key);
    if (hit && !fresh && Date.now() - hit.at < ms) return hit.read;
    const entry = {
        at: Date.now(),
        read: Promise.resolve(read()).then(({ data, error }) => {
            if (error) { console.error("catalogue", error); if (kept.get(key) === entry) kept.delete(key); }
            return (data || []) as T[];
        }),
    };
    kept.set(key, entry);
    return entry.read;
}

/** Every product with its options (archived ones too), by name. A copy: pages edit what they hold. */
export const loadCatalog = async (businessId: string, fresh = false): Promise<any[]> =>
    (await once(catalogs, businessId, KEEP_MS, fresh, () => supabase.from("products").select(COLS).eq("business_id", businessId).order("name")))
        .map(p => ({ ...p, variants: (p.variants || []).map((v: any) => ({ ...v })) }));

/** Names and descriptions only, for filters and labels. */
export const loadProductNames = (businessId: string) =>
    once(names, businessId, 10 * 60_000, false, () => supabase.from("products").select("id, name, description").eq("business_id", businessId).order("name"));

/** The bundles, kept with the catalogue: every order page and every chat that shows an order reads them. A copy too. */
export const keptBundles = async (businessId: string): Promise<Bundle[]> =>
    structuredClone(await once(bundleLists, businessId, KEEP_MS, false, () => loadBundles(supabase, businessId).then(r => ({ data: r.bundles, error: r.error ?? null }))));

export function forgetCatalog() { catalogs.clear(); names.clear(); bundleLists.clear(); }

/** The pages that change products or their stock. */
export const changesCatalog = (path: string) => /^\/(products|inventory|purchases)(\/|$)/.test(path);
