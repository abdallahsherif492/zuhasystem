import { admin } from "@/lib/whatsapp/server";
import { cleanShopDomain, shopifyAccessToken } from "@/lib/shopify-token";
import { fileOf } from "./films";
import type { Shot } from "./types";

/**
 * A lasting home for a sales page's pictures and videos. EasyOrders writes down the links it is given and never copies what is behind
 * them (seen 28 Dec 2026: ten minutes later they were still ours), and its API takes no files; our own bucket's links run out, and its
 * traffic is counted. So they are kept on the business's own Shopify shop, on a draft product no customer sees: its links last, and
 * its traffic costs nothing. The app needs no more than `write_products`.
 */

const VERSION = "2026-10", NO_SHOP = "الصور محتاجة مكان دايم على النت، وشوبيفاي مش مربوط بالسيستم. اربطه من الإعدادات، تبويب Order Platforms، وجرّب تاني.";
type Json = Record<string, unknown>;
export interface Shop { domain: string; token: string }
export async function shopOf(b: string): Promise<Shop | { error: string }> {
    const { data } = await admin.from("businesses").select("s:theme_config->integrations->platforms->shopify, t:theme_config->>shopify_token").eq("id", b).maybeSingle(), x = data as { s: Parameters<typeof shopifyAccessToken>[0]; t: string | null } | null;
    if (!x?.s?.storeDomain) return { error: NO_SHOP };
    const token = await shopifyAccessToken(x.s, x.t).catch(() => null);
    return token ? { domain: cleanShopDomain(x.s.storeDomain), token } : { error: "شوبيفاي رفض بيانات الربط. راجعها من الإعدادات، تبويب Order Platforms." };
}
async function ask<T>(s: Shop, query: string, variables: Json): Promise<T | { error: string }> {
    for (let i = 0; ; i++) {
        const res = await fetch(`https://${s.domain}/admin/api/${VERSION}/graphql.json`, { method: "POST", headers: { "X-Shopify-Access-Token": s.token, "Content-Type": "application/json" }, body: JSON.stringify({ query, variables }), cache: "no-store", signal: AbortSignal.timeout(20_000) }).catch((e: { cause?: { code?: string } }) => e.cause?.code === "UND_ERR_CONNECT_TIMEOUT" ? "never" as const : null);
        // It never got there: asking again cannot make a thing twice.
        if (res === "never" && i < 2) continue;
        if (!res || res === "never") return { error: "شوبيفاي مردش. جرّب تاني كمان دقيقة." };
        const j = await res.json().catch(() => null) as { data?: T; errors?: { message?: string; extensions?: { code?: string } }[] } | null, said = Array.isArray(j?.errors) ? j.errors[0] : undefined;
        if ((res.status === 429 || said?.extensions?.code === "THROTTLED") && i < 2) { await new Promise(ok => setTimeout(ok, 2500)); continue; }
        if (said?.extensions?.code === "ACCESS_DENIED") return { error: "تطبيق شوبيفاي المربوط مالوش صلاحية يضيف منتجات (write_products)." };
        return res.ok && j?.data && !said ? j.data : { error: `شوبيفاي رفض: ${String(said?.message || res.status).slice(0, 160)}` };
    }
}
const refused = (e: { message: string }[] | undefined) => e?.length ? { error: `شوبيفاي رفض: ${e[0].message.slice(0, 160)}` } : null;

const MEDIA = "media(first: 60) { nodes { id alt status mediaErrors { message } ... on MediaImage { image { url } } ... on Video { originalSource { url mimeType } sources { url mimeType height width } } } }";
interface Film { url: string; mimeType: string; height: number; width: number }
interface Media { id: string; alt: string | null; status: string; mediaErrors?: { message: string }[]; image?: { url: string } | null; originalSource?: { url: string; mimeType: string } | null; sources?: Film[] }
export interface Kept { id: string; ready: boolean; failed: string | null; /** For the page: plays on every phone. */ url: string | null; /** As it was sent, for the ad. */ full: string | null }
/** The one the page plays: an MP4 of 720 lines at most, the largest of those. */
export function filmFor(list: Film[]): string | null {
    const ok = list.filter(f => /mp4/i.test(f.mimeType)).map(f => ({ ...f, lines: Math.min(f.height, f.width) })).sort((a, b) => b.lines - a.lines);
    return (ok.find(f => f.lines <= 720) || ok.at(-1))?.url || null;
}
/** Ours are known by the picture's id, written in what Shopify calls its alt. */
export function keptIn(nodes: Media[]): Map<string, Kept> {
    const out = new Map<string, Kept>();
    for (const m of nodes) {
        const id = m.alt?.match(/^shot (\w+)$/)?.[1], failed = m.status === "FAILED" ? m.mediaErrors?.[0]?.message || "مش مقروء" : null, url = m.image?.url.replace(/\?v=\d+$/, "") || filmFor(m.sources || []);
        // One that failed gives way to one sent after it.
        if (id && (!out.has(id) || out.get(id)!.failed)) out.set(id, { id: m.id, ready: m.status === "READY" && !!url, failed, url: url || null, full: m.originalSource && /mp4/i.test(m.originalSource.mimeType) ? m.originalSource.url : null });
    }
    return out;
}
export async function keptAt(s: Shop, home: string): Promise<Map<string, Kept> | { error: string; gone?: true }> {
    const r = await ask<{ product: { media: { nodes: Media[] } } | null }>(s, `query($id: ID!) { product(id: $id) { ${MEDIA} } }`, { id: home });
    return "error" in r ? r : r.product ? keptIn(r.product.media.nodes) : { error: "منتج الصور اتمسح من شوبيفاي.", gone: true };
}
/** The draft that holds them: one for each launch, found again by its tag when a try got no answer. */
export async function homeFor(s: Shop, launch: string, name: string): Promise<{ id: string } | { error: string }> {
    const tag = `launch-${launch.slice(0, 8)}`, was = await ask<{ products: { nodes: { id: string }[] } }>(s, "query($q: String!) { products(first: 1, query: $q) { nodes { id } } }", { q: `tag:'${tag}' AND status:draft` });
    if ("error" in was) return was;
    if (was.products.nodes[0]) return { id: was.products.nodes[0].id };
    const r = await ask<{ productCreate: { product: { id: string } | null; userErrors: { message: string }[] } }>(s, "mutation($p: ProductCreateInput!) { productCreate(product: $p) { product { id } userErrors { message } } }", { p: { title: `صور ${name} (متتمسحش)`, status: "DRAFT", tags: [tag, "ecommerx-media"], descriptionHtml: "<p>هنا صور وفيديوهات صفحة المنتج على ايزي أوردرز. لو اتمسح، هتختفي من الصفحة.</p>" } });
    return "error" in r ? r : refused(r.productCreate.userErrors) || (r.productCreate.product ? { id: r.productCreate.product.id } : { error: "شوبيفاي ماعملش منتج الصور. جرّب تاني." });
}
/** Our files put on it. What is there already is not sent again. */
export async function sendHome(s: Shop, home: string, shots: Shot[]): Promise<{ ok: true } | { error: string; gone?: true }> {
    const have = await keptAt(s, home);
    if ("error" in have) return have;
    const lot = shots.filter(x => { const k = have.get(x.id); return !k || k.failed; });
    if (!lot.length) return { ok: true };
    const files = await Promise.all(lot.map(x => fileOf(x.path!)));
    if (files.some(f => !f)) return { error: "صورة أو فيديو من اللي اخترتهم مش موجود عندنا. دوس تاني." };
    const r = await ask<{ stagedUploadsCreate: { stagedTargets: { url: string; resourceUrl: string; parameters: { name: string; value: string }[] }[]; userErrors: { message: string }[] } }>(s, "mutation($i: [StagedUploadInput!]!) { stagedUploadsCreate(input: $i) { stagedTargets { url resourceUrl parameters { name value } } userErrors { message } } }", {
        i: lot.map((x, i) => ({ filename: x.path!.split("/")[1], mimeType: files[i]!.type, resource: x.kind === "video" ? "VIDEO" : "IMAGE", fileSize: String(files[i]!.size), httpMethod: "POST" })),
    });
    if ("error" in r) return r;
    const to = r.stagedUploadsCreate.stagedTargets, no = refused(r.stagedUploadsCreate.userErrors);
    if (no || to?.length !== lot.length) return no || { error: "شوبيفاي مادّاش مكان للصور. جرّب تاني." };
    const sent = await Promise.all(to.map(async (t, i) => {
        const f = new FormData();
        for (const p of t.parameters) f.append(p.name, p.value);
        f.append("file", files[i]!, lot[i].path!.split("/")[1]);
        return fetch(t.url, { method: "POST", body: f, signal: AbortSignal.timeout(45_000) }).then(x => x.ok).catch(() => false);
    }));
    if (sent.includes(false)) return { error: "ملف ماوصلش شوبيفاي كامل. جرّب تاني." };
    const done = await ask<{ productUpdate: { userErrors: { message: string }[] } }>(s, "mutation($p: ProductUpdateInput!, $m: [CreateMediaInput!]) { productUpdate(product: $p, media: $m) { product { id } userErrors { message } } }", { p: { id: home }, m: lot.map((x, i) => ({ originalSource: to[i].resourceUrl, alt: `shot ${x.id}`, mediaContentType: x.kind === "video" ? "VIDEO" : "IMAGE" })) });
    return "error" in done ? done : refused(done.productUpdate.userErrors) || { ok: true };
}
