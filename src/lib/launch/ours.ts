import { graphGet, type MetaAccount } from "@/lib/ads/meta-api";
import { admin } from "@/lib/whatsapp/server";
import { factsFrom } from "./rules";
import { kindOf, linesOf, type PageLine } from "./redo";
import { picturesIn, readPlaced, searchPlaced, storeKey } from "./store";

/** A product we sell already, as the launch needs it: what our system and the store say of it. Nothing here writes. */

const CODE = /(?<![A-Za-z0-9])([A-Za-z]{1,4}\d{1,4})(?![A-Za-z0-9])/;
interface Variant { sku: string | null; sale_price: number | null; cost_price: number | null }
/** The code people know it by: the one in its name when a colour's own is «PW2-Pink», else its first. */
export function baseCode(name: string, skus: (string | null)[]): string {
    const all = skus.map(s => String(s || "").trim().toUpperCase()).filter(Boolean), said = name.match(new RegExp(CODE, "g"))?.at(-1)?.toUpperCase(), clean = all.filter(s => /^[A-Z]{1,4}\d{1,4}$/.test(s));
    return said && all.some(s => s === said || s.startsWith(`${said}-`)) ? said : clean[0] || said || all[0] || "";
}
export interface Ours { system: string; name: string; en: string; code: string; cost: number | null; price: number | null; picture: string | null; vendor: string; link: string | null; niche: string; /** What the finder's own copy of the supplier's post says. */ text: string }
/** By its code, or by its number in the system. */
export async function oursOf(b: string, q: { code?: string; system?: string }): Promise<Ours | { error: string }> {
    let system = q.system;
    const code = (q.code || "").trim();
    if (!system && code) {
        const { data } = await admin.from("variants").select("product_id, sku").eq("business_id", b).or(`sku.ilike.${code.replace(/[^\w-]/g, "")},sku.ilike.${code.replace(/[^\w-]/g, "")}-%`).not("archived", "is", true).limit(20);
        system = (data?.find(v => String(v.sku).toLowerCase() === code.toLowerCase()) || data?.[0])?.product_id as string | undefined;
        // Some are known by a code that is only in their name.
        if (!system) system = (await admin.from("products").select("id, name").eq("business_id", b).not("archived", "is", true).ilike("name", `%${code.replace(/[^\w-]/g, "")}%`).limit(5)).data?.find(p => new RegExp(`(?<![A-Za-z0-9])${code.replace(/[^\w-]/g, "")}(?![A-Za-z0-9])`, "i").test(p.name))?.id;
    }
    if (!system) return { error: code ? `مالقيتش منتج عندك كوده ${code}.` : "مالقيتش المنتج ده في السيستم." };
    const [{ data: p }, { data: v }, { data: f }] = await Promise.all([
        admin.from("products").select("id, name, vendor, image_url, description").eq("business_id", b).eq("id", system).maybeSingle(), admin.from("variants").select("sku, sale_price, cost_price").eq("business_id", b).eq("product_id", system).not("archived", "is", true).limit(60),
        admin.from("finder_products").select("name_en, niche, offers, detail").eq("business_id", b).eq("made_product_id", system).limit(1).maybeSingle(),
    ]);
    if (!p) return { error: "مالقيتش المنتج ده في السيستم." };
    const rows = (v || []) as Variant[], base = baseCode(p.name, rows.map(r => r.sku)), main = rows.find(r => r.sku?.toUpperCase() === base) || rows[0], name = p.name.split("|")[0].replace(new RegExp(`[\\s–-]*(?<![A-Za-z0-9])${base || "\u0000"}(?![A-Za-z0-9])[\\s–-]*`, "i"), " ").replace(/\s+/g, " ").trim() || p.name, offer = (f?.offers as { vendor: string; url: string }[] | undefined)?.[0];
    return {
        system, name, en: f?.name_en || (/[ء-ي]/.test(name) ? "" : name.replace(/[^A-Za-z0-9 ()&'-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 70)), code: base, cost: Number(main?.cost_price) || null, price: Number(main?.sale_price) || null, picture: /^https:/.test(p.image_url || "") ? p.image_url : null,
        vendor: offer?.vendor || p.vendor || "", link: offer?.url || null, niche: f?.niche || "other", text: [String((f?.detail as { text?: string } | null)?.text || ""), String(p.description || "")].filter(Boolean).join("\n"),
    };
}

export interface Shelf { id: string; slug: string; name: string; /** What the customer pays there. */ price: number | null; hidden: boolean; pictures: string[]; text: string; /** How its page is made, and every line on it. */ kind: string; lines: PageLine[] }
/** Where its own ads send people already: a page is sometimes there under another code, or under none. */
export async function adLink(b: string, acc: MetaAccount, code: string, campaign?: string): Promise<string | null> {
    const at = () => admin.from("meta_ad_objects").select("id, name, effective_status, parent_id").eq("business_id", b).order("created_time", { ascending: false });
    const sets = campaign ? ((await at().eq("level", "adset").eq("parent_id", campaign).limit(20)).data || []).map(s => s.id) : [], { data } = campaign ? await at().eq("level", "ad").in("parent_id", sets).limit(6) : await at().eq("level", "ad").ilike("name", `%${code.replace(/[^\w-]/g, "")}%`).limit(12);
    const ads = (data || []).filter(a => campaign || new RegExp(`(?<![A-Za-z0-9])${code.replace(/[^\w-]/g, "")}(?![A-Za-z0-9])`, "i").test(a.name || "")).sort((x, y) => Number(y.effective_status === "ACTIVE") - Number(x.effective_status === "ACTIVE")).slice(0, 6);
    if (!ads.length) return null;
    const r = await graphGet("", acc.token, { ids: ads.map(a => a.id).join(","), fields: "creative{object_story_spec}" }), all = (r.ok ? r.data[0] || {} : {}) as Record<string, { creative?: { object_story_spec?: { video_data?: { call_to_action?: { value?: { link?: string } } }; link_data?: { link?: string } } } }>;
    for (const a of ads) { const s = all[a.id]?.creative?.object_story_spec, l = s?.video_data?.call_to_action?.value?.link || s?.link_data?.link || ""; if (/^https:\/\/[^/]+\/products\/[^/?]+/.test(l)) return l.split("?")[0]; }
    return null;
}
/** Its page in the store, by its code; else the page its ads open. Null: it has none there. */
export async function shelfOf(b: string, code: string, link?: () => Promise<string | null>): Promise<Shelf & { url?: string } | null | { error: string }> {
    const key = await storeKey(b);
    if (!key) return null;
    const r = await searchPlaced(key, "sku", code);
    if ("error" in r) return r;
    let row = r.rows.find(p => !p.hidden), url: string | undefined;
    if (!row && link) {
        const to = await link().catch(() => null), slug = to ? decodeURIComponent(to.split("/products/")[1]) : "", s = slug ? await searchPlaced(key, "slug", slug) : null, there = s && "rows" in s ? s.rows.find(p => !p.hidden) : undefined;
        if (to && there) { row = there; url = to; }
    }
    row ||= r.rows[0];
    return row ? shelfAt(key, String(row.id), code, url) : null;
}
/** One product of the store, by its number there. */
export async function shelfAt(key: string, id: string, code: string, url?: string): Promise<Shelf & { url?: string } | { error: string }> {
    const w = await readPlaced(key, id);
    if (!w.ok) return { error: w.error };
    const d = w.data, text = String(d.description || "").replace(/<(?:br|\/p|\/li|\/h\d|\/div)[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
    return { id, slug: String(d.slug || ""), kind: kindOf(d, code), lines: linesOf(d), name: String(d.name || ""), price: Number(d.sale_price) || Number(d.price) || null, hidden: d.hidden === true, ...(url ? { url } : {}), pictures: picturesIn(d).filter(u => /^https:.*\.(?:jpe?g|png|webp)(?:\?|$)/i.test(u)).slice(0, 10), text };
}
/** What we may say of it: neither its shipping, its price, nor a promise the shop does not keep any more. */
const PROMISE = /مورد|تكلف|مخزن|مصنع|معاين|مجان|ضمان|استبدال|استرجاع|مرتجع|الاستلام|الشحن|شحن|التوصيل|نموذج الطلب|تسجيل الطلب|واتساب|مكالم|للطلب|اطلب|عروض|كمية محدودة|لفترة/;
export const factsOfOurs = (...texts: string[]) => [...new Set(factsFrom(texts.filter(Boolean).join("\n")).split("\n").flatMap(l => l.length > 220 ? l.split(/(?<=[.؛!؟])\s+/) : [l]).map(l => l.replace(/^[✓✔•▪️🔸\-*\s]+/u, "").trim()).filter(l => l.length > 2 && !PROMISE.test(l) && !/[?؟]$/.test(l)))].join("\n").slice(0, 2500);
