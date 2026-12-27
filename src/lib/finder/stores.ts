import { createHash } from "crypto";

/**
 * A competitor's store, as anyone sees it: what it sells and for how much, what sells best there, what is new. Read once a
 * day and lightly, by the doors the store leaves open: its robots.txt is asked first, and a store that says no is left
 * alone (its ads still tell what it works on).
 */

export type Shop = "woocommerce" | "shopify" | "easyorders";
export interface Item { /** The path of its page: the same product in the store and in an ad. */ key: string; name: string; url: string; price: number | null; was: number | null; picture: string | null; /** Its place among the best sellers; on Shopify, on the front page. */ rank: number | null; /** Its place among the newest. */ newest: number | null }
export interface StoreRead { shop: Shop; total: number; /** A short mark of everything it has: what was not there the last time is new. */ marks: string[]; items: Item[] }

const UA = "Mozilla/5.0 (compatible; product-reader/1.0)", BEST = 100, NEWEST = 20, PAGES = 12;
export const CLOSED = "المتجر قافل القراية على السيستم، فبنتابعه من إعلاناته بس";
export class Closed extends Error {}
const rest = (ms: number) => new Promise(r => setTimeout(r, ms));

/** A public page, only as much of it as is needed. */
async function read(url: string, o: { most?: number; until?: RegExp; wait?: number; head?: (h: Headers) => void } = {}): Promise<string> {
    const res = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "ar,en;q=0.8" }, signal: AbortSignal.timeout(o.wait ?? 15_000) });
    if ([401, 403, 429, 503].includes(res.status)) throw new Closed(CLOSED);
    if (!res.ok || !res.body) throw new Error(`رد ${res.status}`);
    o.head?.(res.headers);
    const reader = res.body.getReader(), words = new TextDecoder();
    let text = "";
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        text += words.decode(value, { stream: true });
        if (text.length > (o.most ?? 6_000_000) || o.until?.test(text)) { await reader.cancel().catch(() => {}); break; }
    }
    if (/cf_chl_|Your connection needs to be verified/.test(text.slice(0, 30_000))) throw new Closed(CLOSED);
    return text;
}

/** Does this robots.txt let everyone read the path? The longest rule that fits wins, and «allow» wins a tie. */
export function mayRead(robots: string, path: string): boolean {
    const rules: { allow: boolean; path: string }[] = [];
    let ours = false, naming = false;
    for (const raw of robots.split(/\r?\n/)) {
        const m = raw.replace(/#.*/, "").trim().match(/^(user-agent|allow|disallow)\s*:\s*(.*)$/i);
        if (!m) continue;
        const what = m[1].toLowerCase(), v = m[2].trim();
        if (what === "user-agent") { if (!naming) ours = false; naming = true; if (v === "*") ours = true; continue; }
        naming = false;
        if (ours && v) rules.push({ allow: what === "allow", path: v });
    }
    const fits = (p: string) => new RegExp(`^${p.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\$(?!$)/g, "\\$")}`).test(path);
    const best = rules.filter(r => fits(r.path)).sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow))[0];
    return !best || best.allow;
}
/** The door: robots.txt that is missing leaves it open; one that cannot be read closes it. */
async function door(host: string): Promise<(path: string) => void> {
    const robots = await read(`https://${host}/robots.txt`, { most: 200_000, wait: 10_000 }).catch(e => { if (e instanceof Closed) throw e; return ""; });
    return path => { if (!mayRead(robots, path)) throw new Closed(CLOSED); };
}

const text = (s: string) => s.replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();
const plainPath = (p: string) => { try { return decodeURIComponent(p); } catch { return p; } };
export const hostOf = (url: string) => { try { return new URL(/^https?:/i.test(url) ? url : `https://${url}`).host.toLowerCase(); } catch { return ""; } };
/** «/product/منظم-دولاب»; of another host than the store's own: with its host. */
export function keyOf(url: string, site: string | null): string {
    try { const u = new URL(url), path = plainPath(u.pathname).replace(/\/+$/, "").toLowerCase(); return site && u.host.replace(/^www\./, "") === site.replace(/^www\./, "") ? path : u.host.replace(/^www\./, "").toLowerCase() + path; } catch { return url.toLowerCase(); }
}
/** The part of a host that is the store's own: Raazz sells on eg.raazz.store and ez.raazz.store. On a shared one, all of it. */
export function baseOf(host: string): string {
    const h = host.toLowerCase().replace(/^www\./, ""), p = h.split(".");
    if (/(?:^|\.)(?:myeasyorders\.com|easy-orders\.net|myshopify\.com|wixsite\.com|wordpress\.com|blogspot\.com|youcan\.store|salla\.sa|zid\.store|expandcart\.com|webflow\.io|netlify\.app|vercel\.app)$/.test(h)) return h;
    return p.slice(p.length > 2 && p.at(-1)!.length === 2 && /^(?:com|co|net|org)$/.test(p.at(-2)!) ? -3 : -2).join(".");
}
const NOT_STORES = /(?:^|\.)(?:facebook|fb|instagram|whatsapp|messenger|m|t|wa|google|goo|youtube|youtu|tiktok|twitter|x|linktr|bit|apple|amazon|noon|jumia|talabat|olx|dubizzle|aliexpress|temu|shein)\.(?:com|me|be|ee|ly|gl|eg|com\.eg)$/;
/** The key of the product an ad leads to; null when it leads to a store's front, a whole section, or a chat. */
export function landingKey(link: string, site: string | null): string | null {
    let u: URL;
    try { u = new URL(link); } catch { return null; }
    const inSection = u.pathname.match(/\/collections\/[^/]+(\/products\/.+)$/), path = plainPath(inSection ? inSection[1] : u.pathname).replace(/\/+$/, "").toLowerCase();
    if (NOT_STORES.test(u.host) || path.length < 3 || /^\/(?:collections|shop|store|cart|checkout|pages|category|categories|product-category|collections\/.*|ar|en|home|index\.\w+)$/.test(path) || /^\/(?:collections|category|product-category|pages)\//.test(path)) return null;
    return keyOf(`${u.origin}${inSection ? inSection[1] : u.pathname}`, site);
}
export const markOf = (key: string) => createHash("sha1").update(key).digest("hex").slice(0, 10);
const num = (v: unknown) => { const n = Number(String(v ?? "").replace(/,/g, "")); return Number.isFinite(n) && n > 0 ? n : null; };
const higher = (was: number | null, price: number | null) => was && price && was > price * 1.02 ? was : null;

// ---------------------------------------------------------------------------
type Woo = { id: number; name: string; permalink: string; is_in_stock?: boolean; prices: { price: string; regular_price: string; currency_minor_unit: number }; images?: { src: string; thumbnail?: string }[] };
const wooItem = (p: Woo, host: string): Item => { const cut = 10 ** (p.prices.currency_minor_unit || 0), price = num(p.prices.price), was = num(p.prices.regular_price); return { key: keyOf(p.permalink, host), name: text(p.name), url: p.permalink, price: price && price / cut, was: higher(was && was / cut, price && price / cut), picture: null, rank: null, newest: null }; };
/** WooCommerce shows its shop as data: the best sellers in order, then the newest. The heavy part, pictures, is asked only for what is new to us. */
async function woo(host: string, known: Set<string>): Promise<StoreRead> {
    let total = 0;
    const ask = async (q: string) => JSON.parse(await read(`https://${host}/wp-json/wc/store/v1/products?${q}`, { head: h => { total = Math.max(total, Number(h.get("x-wp-total")) || 0); } })) as Woo[], light = "_fields=id,name,permalink,prices,is_in_stock";
    (await door(host))("/wp-json/wc/store/v1/products");
    const best = await ask(`per_page=${BEST}&orderby=popularity&order=desc&${light}`);
    await rest(1200);
    const fresh = await ask(`per_page=${NEWEST}&orderby=date&order=desc&${light}`), items = new Map<number, Item>();
    best.forEach((p, i) => items.set(p.id, { ...wooItem(p, host), rank: i + 1 }));
    fresh.forEach((p, i) => items.set(p.id, { ...(items.get(p.id) || wooItem(p, host)), newest: i + 1 }));
    const blind = [...items].filter(([, x]) => !known.has(x.key)).map(([id]) => id);
    for (let i = 0; i < blind.length; i += 16) {
        await rest(1200);
        for (const p of await ask(`include=${blind.slice(i, i + 16).join(",")}&per_page=16&_fields=id,images`)) { const x = items.get(p.id); if (x) x.picture = p.images?.[0]?.thumbnail || p.images?.[0]?.src || null; }
    }
    return { shop: "woocommerce", total: Math.max(items.size, total), marks: [...items.values()].map(x => markOf(x.key)), items: [...items.values()] };
}

/** What a WooCommerce shop has of some words, by its own search. */
export async function searchWoo(host: string, words: string, most = 20): Promise<Item[]> {
    (await door(host))("/wp-json/wc/store/v1/products");
    const list = JSON.parse(await read(`https://${host}/wp-json/wc/store/v1/products?search=${encodeURIComponent(words)}&per_page=${most}&_fields=id,name,permalink,prices,images`)) as Woo[];
    return list.map(p => ({ ...wooItem(p, host), picture: p.images?.[0]?.thumbnail || p.images?.[0]?.src || null }));
}

/** Shopify: its site map has every product with its picture, and the front page what it puts forward. Prices are on the products' own pages (priceAt). */
async function shopify(host: string): Promise<StoreRead> {
    const may = await door(host);
    may("/sitemap.xml"); may("/products/x");
    const tag = (x: string, name: string) => text((x.match(new RegExp(`<${name}>(?:<!\\[CDATA\\[)?([^<\\]]+)`)) || [])[1] || "");
    const maps = [...(await read(`https://${host}/sitemap.xml`)).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => text(m[1])).filter(u => u.includes("sitemap_products_") && hostOf(u) === host).slice(0, 3), items = new Map<string, Item>();
    for (const m of maps) {
        await rest(1200);
        for (const x of (await read(m)).split("<url>").slice(1)) {
            const url = tag(x, "loc"), key = keyOf(url, host), picture = tag(x, "image:loc");
            if (key.startsWith("/products/")) items.set(key, { key, name: tag(x, "image:title") || key.slice(10).replace(/-/g, " "), url, price: null, was: null, picture: picture ? `${picture}${picture.includes("?") ? "&" : "?"}width=480` : null, rank: null, newest: null });
        }
    }
    await rest(1200);
    const front = await read(`https://${host}/`), order = [...new Set([...front.matchAll(/\/products\/([^"'?#&/<>\\\s]+)/g)].map(m => `/products/${plainPath(m[1]).toLowerCase()}`))].filter(k => items.has(k));
    order.forEach((k, i) => { items.get(k)!.rank = i + 1; });
    return { shop: "shopify", total: items.size, marks: [...items.keys()].map(markOf), items: [...items.values()] };
}

/** An EasyOrders store has a site map when its owner turned it on; the newest pages of it are opened, a few a day. */
async function easyorders(host: string, known: Set<string>, until: number): Promise<StoreRead> {
    const may = await door(host);
    may("/sitemap.xml"); may("/products/x");
    const map = await read(`https://${host}/sitemap.xml`).catch(e => { throw e instanceof Closed ? e : new Closed("المتجر مش عارض قايمة منتجاته، فبنتابعه من إعلاناته بس"); });
    const all = map.split("<url>").slice(1).map(x => ({ url: text((x.match(/<loc>([^<]+)/) || [])[1] || ""), at: (x.match(/<lastmod>([^<]+)/) || [])[1] || "" })).filter(x => x.url.includes("/products/")).sort((a, b) => b.at.localeCompare(a.at)), items: Item[] = [];
    for (const x of all.filter(x => !known.has(keyOf(x.url, host))).slice(0, PAGES)) {
        if (Date.now() > until) break;
        await rest(900);
        const p = await pageOf(x.url).catch(() => null);
        if (p) items.push({ key: keyOf(x.url, host), name: p.name, url: x.url, price: p.price, was: p.was, picture: p.picture, rank: null, newest: null });
    }
    return { shop: "easyorders", total: all.length, marks: all.map(x => markOf(keyOf(x.url, host))), items };
}

/** Which kind of store it is, from its front page. */
export async function shopOf(host: string): Promise<Shop | null> {
    const page = await read(`https://${host}/`, { most: 400_000 });
    return /cdn\.shopify|Shopify\.theme/.test(page) ? "shopify" : /easy-orders\.net|easyorders/i.test(page) ? "easyorders" : /woocommerce|wp-content/.test(page) ? "woocommerce" : null;
}

export async function readStore(host: string, shop: Shop | null, known: Set<string>, until: number): Promise<StoreRead> {
    const kind = shop ?? await shopOf(host);
    if (kind === "woocommerce") return woo(host, known);
    if (kind === "shopify") return shopify(host);
    if (kind === "easyorders") return easyorders(host, known, until);
    throw new Closed("مش عارف أقرا نوع المتجر ده، فبنتابعه من إعلاناته بس");
}

// ---------------------------------------------------------------------------
export interface Landing { name: string; price: number | null; was: number | null; picture: string | null }
/** One product's page, on any store: its name, price and picture. */
export async function pageOf(url: string): Promise<Landing | null> {
    const page = await read(url, { most: 700_000 }), next = (page.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/) || [])[1];
    if (next) try {
        const props = JSON.parse(next)?.props?.pageProps, p = props?.product ?? props?.productData;
        if (p?.name) { const a = num(p.price), b = num(p.sale_price); return { name: String(p.name).trim(), price: b ?? a, was: b ? higher(a, b) : null, picture: String(p.thumb || p.images?.[0] || "").replace("easyorders.fra1.digitaloceanspaces.com", "files.easy-orders.net") || null }; }
    } catch { /* read it like any page */ }
    const meta = (name: string) => text((page.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]+content=["']([^"']+)`)) || page.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${name}["']`)) || [])[1] || "");
    const name = meta("og:title"), price = num(meta("og:price:amount") || meta("product:price:amount")) ?? num((page.match(/"price"\s*:\s*"?(\d+(?:\.\d+)?)/) || [])[1]);
    return name ? { name, price, was: null, picture: meta("og:image").replace(/^http:/, "https:") || null } : null;
}
/** A Shopify product's price, from the head of its page: the rest of it is not read. */
export async function priceAt(url: string): Promise<number | null> {
    const head = await read(url, { most: 350_000, until: /(?:og|product):price:amount"\s+content="[^"]+"/ });
    return num((head.match(/(?:og|product):price:amount"\s+content="([^"]+)"/) || [])[1]);
}
