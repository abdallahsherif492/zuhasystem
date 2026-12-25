import { admin } from "@/lib/whatsapp/server";
import type { Facing } from "./ask";
import type { Seen } from "./niches";
import { apart } from "./photos";
import type { Own } from "./rate";
import { alike, rarity, wordsOf } from "./words";

/** What the shop sells (finder_own), and the few of it nearest to a supplier's product. */

export async function ownList(businessId: string): Promise<Own[]> {
    const out: Own[] = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await admin.from("finder_own").select("ref, product_id, name, skus, image, price, cost, seen, print, sold, active").eq("business_id", businessId).order("ref").range(from, from + 999);
        if (error) throw new Error(error.message);
        out.push(...(data || []).map(r => ({
            ref: r.ref as string, productId: r.product_id as string | null, name: r.name as string, skus: (r.skus as string[]) || [], image: r.image as string | null, price: Number(r.price) || null, cost: Number(r.cost) || null,
            seen: r.seen as Seen | null, print: r.print as string | null, sold: r.sold as Own["sold"], active: !!r.active,
        })));
        if ((data || []).length < 1000) return out;
    }
}

export const shortName = (o: Own) => o.name.split("|")[0].trim();
export const tagOf = (o: Own) => o.skus[0] || shortName(o).slice(0, 40);

/** By the same picture first, then by the words of the names. */
export function nearestOf(own: Own[]) {
    const words = new Map(own.map(o => [o.ref, wordsOf(o.name, o.seen?.ar, o.seen?.en)])), rare = rarity([...words.values()]);
    return (x: { seen: Seen; prints: string[]; text: string }, o: { among?: (o: Own) => boolean; least?: number; most?: number } = {}): Facing<Own>[] => {
        const bag = wordsOf(x.seen.ar, x.seen.en, x.text.split("\n").slice(0, 2).join(" "));
        return own.filter(w => w.image && (o.among ? o.among(w) : true))
            .map(w => ({ w, s: Math.max(alike(bag, words.get(w.ref)!, rare), x.prints.some(p => apart(p, w.print) <= 6) ? 1 : 0) + (w.seen?.niche === x.seen.niche ? 0.05 : 0) }))
            .filter(y => y.s >= (o.least ?? 0.16)).sort((a, b) => b.s - a.s).slice(0, o.most ?? 4)
            .map(({ w, s }) => ({ it: w, name: `${shortName(w)}${w.seen?.en ? ` (${w.seen.en})` : ""}`, picture: w.image!, near: s, first: !!w.cost })); // the store's page of a product repeats it, without its cost
    };
}

/** The same few with our small copies instead of the store's heavy pictures, read once for all of them. */
export async function withThumbs(businessId: string, lists: Facing<Own>[][]): Promise<void> {
    const refs = [...new Set(lists.flat().map(f => f.it.ref))], thumbs = new Map<string, string>();
    for (let i = 0; i < refs.length; i += 60) {
        const { data } = await admin.from("finder_own").select("ref, thumb").eq("business_id", businessId).in("ref", refs.slice(i, i + 60)).not("thumb", "is", null);
        for (const r of data || []) thumbs.set(r.ref as string, r.thumb as string);
    }
    for (const f of lists.flat()) f.picture = thumbs.get(f.it.ref) || f.picture;
}
