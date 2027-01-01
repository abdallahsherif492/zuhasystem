import { admin } from "@/lib/whatsapp/server";
import { codeOf } from "@/lib/finder/kit";
import { plain } from "@/lib/finder/words";
import { flat } from "./rules";
import { aboutHtml, mediaFor, metaOf, pageHtml, scopeOf } from "./page";
import type { Launch, PageText } from "./types";

/**
 * The product in our system and in the store (EasyOrders' own API). It goes up hidden with pictures that have a lasting home (home.ts:
 * it copies none itself), then its page is put on, and it is shown only after everything was read back and is right: no customer meets half a page.
 */

const HOST = "https://api.easy-orders.net/api/v1/external-apps";
type Json = Record<string, unknown>;
export async function storeKey(b: string): Promise<string | null> {
    const { data } = await admin.from("businesses").select("a:theme_config->integrations->platforms->easyorders->>apiKey, b:theme_config->>easyorders_api_key").eq("id", b).maybeSingle();
    const x = data as { a: string | null; b: string | null } | null;
    return x?.a || x?.b || null;
}
/** 40 requests a minute for the whole shop, its live orders included: a refusal is waited for, not fought. */
async function call(key: string, method: "GET" | "POST" | "PATCH", path: string, body?: Json): Promise<{ ok: true; data: Json } | { ok: false; status: number; error: string }> {
    for (let i = 0; ; i++) {
        const res = await fetch(`${HOST}/${path}`, { method, headers: { "Api-Key": key, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(25_000) }).catch(() => null);
        // A write that got no answer may have gone through: it is never sent twice from here.
        if (!res) return { ok: false, status: 0, error: "ايزي أوردرز مردش. جرّب تاني كمان دقيقة." };
        if (res.status === 429 && i < 2) { await new Promise(ok => setTimeout(ok, 6000)); continue; }
        const text = await res.text().catch(() => ""), data = (() => { try { return JSON.parse(text) as Json; } catch { return null; } })();
        if (res.ok && data) return { ok: true, data: (data.data && typeof data.data === "object" && !Array.isArray(data.data) ? data.data : data) as Json };
        const said = String(data?.message || data?.error || "").slice(0, 160);
        return { ok: false, status: res.status, error: /api-?key/i.test(said) ? "مفتاح ايزي أوردرز المحفوظ في السيستم مش شغال. اربط المتجر من جديد من صفحة الربط." : res.status === 401 || res.status === 403 ? "مفتاح ايزي أوردرز مالوش صلاحية يضيف منتجات. من الداشبورد: التطبيقات ← الـ API، وفعّل صلاحية إضافة وتعديل المنتجات للمفتاح." : res.status === 429 ? "ايزي أوردرز مشغول بطلبات كتير. جرّب تاني كمان دقيقة." : `ايزي أوردرز رفض: ${said || res.status}` };
    }
}

/** The store's own address for it: «3-Tier-Corner-Spice-Rack-CS37». It is never changed afterwards. */
export const slugOf = (en: string, code: string) => [...en.replace(/[^A-Za-z0-9 ]+/g, " ").trim().split(/\s+/).filter(Boolean).slice(0, 7).map(w => w[0].toUpperCase() + w.slice(1)), code].join("-");
/** The store's shelves, by what the finder calls the product. */
const SHELF: Record<string, string> = { kitchen_org: "organizers", cook: "kitchen", cookware: "kitchen", serve: "kitchen", small_app: "kitchen", clean: "cleaning-products", clothes: "organizers", beauty_org: "organizers", gadget: "lighting-electronics" };
async function shelfOf(key: string, niche: string): Promise<string | null> {
    const r = await call(key, "GET", "categories?page=1&limit=100"), rows = r.ok ? (Array.isArray(r.data) ? r.data : (r.data.data ?? r.data.categories ?? [])) as { id: string; slug?: string; hidden?: boolean }[] : [], find = (s: string) => (Array.isArray(rows) ? rows : []).find(c => c.slug === s)?.id;
    return find(SHELF[niche] || "home") || find("home") || find("other") || null;
}

/** The whole product as the store takes it. An update sends all of it again: what is left out would be wiped. */
export function bodyOf(l: Launch, p: PageText, o: { slug: string; shelf: string | null; pictures: string[]; page: boolean; hidden: boolean }): Json {
    return {
        name: `${p.title} – ${l.code}`, price: l.price, expense: l.cost || 0, description: aboutHtml(p), slug: o.slug, sku: l.code, thumb: o.pictures[0], images: o.pictures.slice(1), ...(o.shelf ? { categories: [{ id: o.shelf }] } : {}),
        meta_description: metaOf(p), position: 0, hidden: o.hidden, quantity: 0, track_stock: false, disable_orders_for_no_stock: false,
        // The page and the order form in one: nobody is sent to a basket.
        is_single_page: true, is_one_page_checkout: true, show_landing_in_same_page: false, buy_now_text: "اضغط هنا للشراء", is_fixed_bottom_buy: true, is_header_hidden: false, is_quantity_hidden: false, hide_related_products: false,
        // No invented visitors and no invented clock.
        fake_visitors_min: 0, fake_visitors_max: 0, fake_timer_hours: 0, is_free_shipping: false,
        features: o.page ? [{ type: "html", position: 0, html: pageHtml(l, p, true), advanced_text: "" }, { type: "product_details_and_checkout_form", position: 1, advanced_text: "", faqs: [], social_reviews: [] }] : [],
    };
}
export interface Placed { id: string; slug: string; url: string; shelf: string | null; pictures: string[] }
/** The main picture, then the rest in the order they were sent (a video among them is kept like a picture). */
export const picturesIn = (d: Json) => [String(d.thumb || ""), ...(Array.isArray(d.images) ? d.images : []).map(x => typeof x === "string" ? x : String((x as { url?: string })?.url || ""))].filter(Boolean);

/** Is there one at this address already? (A try that got no answer may have made it.) Not knowing is not «no»: then nothing is added. */
export async function findPlaced(key: string, slug: string): Promise<{ found: Json | null } | { error: string }> {
    const r = await searchPlaced(key, "slug", slug);
    return "error" in r ? r : { found: r.rows.find(p => p.slug === slug) || null };
}
export async function searchPlaced(key: string, by: "slug" | "sku", is: string): Promise<{ rows: Json[] } | { error: string }> {
    const r = await call(key, "GET", `products?page=1&limit=20&filter=${encodeURIComponent(`${by}||eq||${is}`)}`);
    if (!r.ok) return { error: r.error };
    const rows = (Array.isArray(r.data) ? r.data : r.data.data ?? r.data.products ?? []) as Json[];
    return { rows: Array.isArray(rows) ? rows : [] };
}
const htmlOf = (d: Json) => ((d.features as { type?: string; html?: string }[] | undefined) || []).filter(f => f?.type === "html").map(f => String(f.html || "")).join("\n");
/** Made from here: still hidden with this code on it, or with this page on it. Any other product at that address is somebody's work and is not touched. */
const isOurs = (d: Json, l: Launch) => htmlOf(d).includes(scopeOf(l.code)) || d.hidden === true && (String(d.sku || "").trim().toUpperCase() === l.code || String(d.name || "").trim().toUpperCase().endsWith(l.code)) && !htmlOf(d);
/** First: hidden and without its page. */
export async function placeIt(key: string, l: Launch, p: PageText, links: string[]): Promise<Placed | { error: string }> {
    const slug = slugOf(l.en, l.code), was = await findPlaced(key, slug);
    if ("error" in was) return was;
    if (was.found) {
        const whole = await call(key, "GET", `products/${was.found.id}`);
        if (!whole.ok) return { error: whole.error };
        if (!isOurs(whole.data, l)) return { error: `فيه منتج في الستور على نفس اللينك: «${String(whole.data.name || slug).slice(0, 80)}». مالمسناهوش. غيّر الكود أو الاسم الإنجليزي وجرّب تاني.` };
        return addPictures(key, String(was.found.id), links);
    }
    const shelf = await shelfOf(key, l.niche), r = await call(key, "POST", "products", bodyOf(l, p, { slug, shelf, pictures: links, page: false, hidden: true }));
    if (!r.ok) { const late = r.status === 0 || r.status >= 500 ? await findPlaced(key, slug) : null; return late && "found" in late && late.found ? { id: String(late.found.id), slug, url: "", shelf, pictures: picturesIn(late.found) } : { error: r.error }; }
    return r.data.id ? { id: String(r.data.id), slug: String(r.data.slug || slug), url: "", shelf, pictures: picturesIn(r.data) } : { error: "ايزي أوردرز مارجعش رقم المنتج." };
}
export const readPlaced = (key: string, id: string) => call(key, "GET", `products/${id}`);
/** The product as it was read, with what was changed in it: what is left out of an update would be wiped. */
export const sendBack = (key: string, id: string, d: Json) => { const { created_at: _c, updated_at: _u, ...rest } = d; return call(key, "PATCH", `products/${id}`, rest); };
/** Other pictures on a product that is up. The rest of it is sent back as it is. */
async function addPictures(key: string, id: string, links: string[]): Promise<Placed | { error: string }> {
    const now = await readPlaced(key, id);
    if (!now.ok) return { error: now.error };
    const of = (d: Json): Placed => ({ id, slug: String(d.slug || ""), url: "", shelf: (d.categories as { id: string }[] | undefined)?.[0]?.id ?? null, pictures: picturesIn(d) });
    const { created_at: _c, updated_at: _u, ...rest } = now.data, r = await call(key, "PATCH", `products/${id}`, { ...rest, thumb: links[0], images: links.slice(1) });
    return r.ok ? of({ ...now.data, ...r.data }) : { error: r.error };
}
/** Then its page and everything else, whole. */
export async function dressIt(key: string, l: Launch, p: PageText, at: Placed, hidden: boolean): Promise<{ ok: true } | { error: string }> {
    const now = await readPlaced(key, at.id);
    if (!now.ok) return { error: now.error };
    // What the store added of its own stays (its variants, an offer the owner put there by hand).
    const keepOf = Object.fromEntries(["variants", "variations", "offers", "quantity_offers", "related_products", "reviews", "tags"].flatMap(k => now.data[k] !== undefined && now.data[k] !== null ? [[k, now.data[k]]] : []));
    const shelf = at.shelf || ((now.data.categories as { id: string }[] | undefined)?.[0]?.id ?? null), body = bodyOf(l, p, { slug: String(now.data.slug || at.slug), shelf, pictures: at.pictures, page: true, hidden }), mine = body.features as Json[];
    // A part somebody added to the page in the store's own editor stays, after ours.
    const theirs = ((now.data.features as Json[] | undefined) || []).filter(f => f && f.type !== "product_details_and_checkout_form" && !(f.type === "html" && String(f.html || "").includes(scopeOf(l.code))));
    const r = await call(key, "PATCH", `products/${at.id}`, { ...keepOf, ...body, features: [...mine, ...theirs.map((f, i) => ({ ...f, position: mine.length + i }))] });
    return r.ok ? { ok: true } : { error: r.error };
}
/** Whether a link opens. A first connection that is cut after half a second says nothing about it (seen 28 Dec 2026): it is asked three times. */
export async function opens(url: string): Promise<boolean> {
    for (let i = 0; i < 3; i++) {
        if (i) await new Promise(ok => setTimeout(ok, 700));
        if (await fetch(url, { headers: { Range: "bytes=0-50" }, cache: "no-store", signal: AbortSignal.timeout(6_000) }).then(async x => { await x.body?.cancel(); return x.ok; }).catch(() => false)) return true;
    }
    return false;
}
/** Read back, line by line. */
export async function checkPlaced(key: string, l: Launch, p: PageText, at: Placed, shown: boolean): Promise<{ say: string; ok: boolean; note?: string }[]> {
    const r = await readPlaced(key, at.id);
    if (!r.ok) return [{ say: "المنتج بيتقري من الستور", ok: false, note: r.error }];
    const d = r.data, html = htmlOf(d), read = flat(html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")).replace(/\s+/g, " "), order = (d.features as { type: string }[] | undefined)?.some(f => f.type === "product_details_and_checkout_form"), m = mediaFor(l), files = [m.main, ...m.pics, m.film].flatMap(s => s?.hosted ? [s.hosted] : []);
    const open = await Promise.all(files.map(opens));
    return [
        { say: "السعر في الستور هو السعر اللي حددته", ok: Number(d.price) === l.price, note: Number(d.price) === l.price ? undefined : `مكتوب ${d.price}` },
        { say: "الصفحة راكبة على المنتج", ok: html.includes(scopeOf(l.code)) && [p.hook, p.scene.title, p.order.title].every(t => read.includes(flat(t).replace(/\s+/g, " ").trim())) },
        { say: "فورم الطلب في نفس الصفحة", ok: !!order && d.is_one_page_checkout === true && d.is_single_page === true },
        { say: "الصور والفيديو بيفتحوا من الستور", ok: open.length > 0 && open.every(Boolean) },
        { say: shown ? "المنتج ظاهر للعملاء" : "المنتج مخفي لحد ما يكمل", ok: (d.hidden === true) !== shown },
    ];
}

// ---------------------------------------------------------------------------
// Our own system

/** Every code that is used, ours and the new ones', in small letters. */
export async function codesOf(b: string): Promise<Set<string>> {
    const [{ data: v }, { data: k }, { data: l }] = await Promise.all([
        admin.from("variants").select("sku").eq("business_id", b).not("sku", "is", null).limit(4000), admin.from("finder_products").select("code:kit->>code, sent:detail->>code").eq("business_id", b).or("kit.not.is.null,detail->>code.not.is.null").limit(2000), admin.from("launches").select("code:data->>code").eq("business_id", b).limit(500),
    ]);
    return new Set([/* «GRC3-5» is a size of GRC3: both are used */ ...(v || []).flatMap(x => [String(x.sku), String(x.sku).split("-")[0]]), ...((k || []) as { code: string | null; sent: string | null }[]).flatMap(x => [x.code || "", x.sent || ""]), ...((l || []) as { code: string | null }[]).map(x => x.code || "")].map(s => s.trim().toLowerCase()).filter(Boolean));
}
const letters = (en: string) => { const w = en.replace(/[^A-Za-z ]/g, " ").trim().split(/\s+/).filter(x => !/^(?:for|with|the|of|and|a|to|in)$/i.test(x)); return w.length > 1 ? w[0][0] + w.at(-1)![0] : (w[0] || "Z").slice(0, 2); };
export const freeCode = (en: string, taken: Set<string>) => codeOf(letters(en), taken);

/** The product in our system: once. A product of the same code is that product when it is the same thing, and a clash when it is not. */
export async function systemProduct(b: string, l: Launch, p: PageText): Promise<{ id: string } | { error: string }> {
    const { data: same } = await admin.from("variants").select("product_id, products(name)").eq("business_id", b).ilike("sku", l.code).not("archived", "is", true).limit(1).maybeSingle(), name = `${l.en} ${l.code}`.trim();
    if (same) { const other = String((same.products as unknown as { name?: string } | null)?.name || ""); if (l.made?.system === same.product_id || plain(other) === plain(name)) { await admin.from("variants").update({ sale_price: l.price, cost_price: l.cost }).eq("business_id", b).eq("product_id", same.product_id).ilike("sku", l.code); return { id: same.product_id as string }; } return { error: `الكود ${l.code} مستخدم لمنتج تاني: «${other}». غيّر الكود.` }; }
    // One of this launch that is there already: its price and cost follow what was decided here.
    const { data, error } = await admin.rpc("save_product", { p_business_id: b, p_product: { name, description: [p.title, p.about, ...p.facts.map(f => `🔸 ${f}`)].join("\n"), variants: [{ title: "Default", sku: l.code, sale_price: l.price, cost_price: l.cost, track_inventory: false }] } });
    if (error || !data) return { error: /مستخدم للمنتج/.test(error?.message || "") ? error!.message : "المنتج ماتحفظش في السيستم. جرّب تاني." };
    await admin.from("products").update({ vendor: l.vendor || null, image_url: l.picture }).eq("business_id", b).eq("id", data);
    return { id: data as string };
}
/** «منتجات جديدة» follows its orders and its ads from now on. */
export async function linkFinder(b: string, l: Launch, system: string, by: string) {
    const main = l.shots.find(s => s.on && s.kind === "photo")?.hosted, now = new Date().toISOString();
    if (main) await admin.from("products").update({ image_url: main }).eq("business_id", b).eq("id", system);
    if (l.productId) await admin.from("finder_products").update({ status: "made", made_product_id: system, status_by: by, status_at: now, updated_at: now }).eq("business_id", b).eq("id", l.productId);
}
