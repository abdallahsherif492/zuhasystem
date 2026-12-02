import { NextResponse } from "next/server";
import { admin, memberOf } from "@/lib/whatsapp/server";

/**
 * Pictures for products the catalogue has none for, from the EasyOrders store
 * (the purchase list PDF). Matched by the product's code («SB76», «MSO-13»)
 * in the store product's name or link, or by the same name; a product with no
 * single match gets none and the PDF goes on without its picture.
 * Body: { business_id, products: [{ id, name }] } → { images: { [id]: url } }.
 */

export const maxDuration = 30;

const EO = "https://api.easy-orders.net/api/v1/external-apps";

const words = (s: string) => s.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
/** Codes in a name: «SB76», «MSO-13» → MSO13, «W09». */
const codesOf = (name: string) => {
    const out = new Set<string>();
    for (const raw of name.toUpperCase().split(/[^A-Z0-9-]+/)) {
        const c = raw.replace(/-/g, "");
        if (/^[A-Z]{1,4}\d{1,4}[A-Z]?$/.test(c)) out.add(c);
    }
    return [...out];
};
const fold = (s: string) => s.replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();

export async function POST(request: Request) {
    const body = await request.json().catch(() => null) as { business_id?: string; products?: { id?: unknown; name?: unknown }[] } | null;
    const businessId = body?.business_id;
    const wanted = (body?.products || []).filter(p => typeof p.id === "string" && typeof p.name === "string").slice(0, 300) as { id: string; name: string }[];
    if (!businessId) return NextResponse.json({ error: "بيانات ناقصة." }, { status: 400 });
    const who = await memberOf(businessId);
    if ("error" in who) return NextResponse.json({ error: who.error }, { status: who.status });
    if (!wanted.length) return NextResponse.json({ images: {} });

    const { data: biz } = await admin.from("businesses").select("theme_config").eq("id", businessId).single();
    const tc = (biz?.theme_config || {}) as { integrations?: { platforms?: { easyorders?: { apiKey?: string } } }; easyorders_api_key?: string };
    const key = tc.integrations?.platforms?.easyorders?.apiKey || tc.easyorders_api_key;
    if (!key) return NextResponse.json({ images: {} });

    // The store's products: name, link and picture.
    const store: { name: string; slug: string; thumb: string }[] = [];
    try {
        for (let page = 1; page <= 20; page++) {
            const res = await fetch(`${EO}/products?page=${page}&limit=50`, { headers: { "Api-Key": key }, signal: AbortSignal.timeout(10_000) });
            if (!res.ok) break;
            const out = await res.json() as { data?: { name?: string; slug?: string; thumb?: string; images?: string[] }[]; totalPages?: number };
            for (const p of out.data || []) {
                const thumb = p.thumb || p.images?.[0];
                if (thumb) store.push({ name: String(p.name || ""), slug: String(p.slug || ""), thumb });
            }
            if (!out.totalPages || page >= out.totalPages) break;
        }
    } catch { /* the PDF goes on with the pictures it has */ }

    const tokens = store.map(p => {
        const w = [...words(p.name), ...words(p.slug)];
        // «MSO-13» in a link is two words; joined, it is the code.
        return new Set([...w, ...w.slice(1).map((x, i) => w[i] + x)]);
    });
    const images: Record<string, string> = {};
    for (const p of wanted) {
        let hits = new Set<number>();
        for (const code of codesOf(p.name)) store.forEach((_, i) => { if (tokens[i].has(code)) hits.add(i); });
        if (hits.size !== 1) {
            const n = fold(p.name);
            hits = new Set(store.map((s, i) => (fold(s.name) === n ? i : -1)).filter(i => i >= 0));
        }
        if (hits.size === 1) images[p.id] = store[[...hits][0]].thumb;
    }
    return NextResponse.json({ images });
}
