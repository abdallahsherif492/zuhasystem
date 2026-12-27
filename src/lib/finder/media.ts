import { plain, wordsOf } from "./words";
import { reelsOf } from "./allowance";
import type { Photo, Video } from "./talk";

/**
 * Videos (TikTok and Instagram, nothing else: the owner's wish) and pictures of a product from open pages that allow being
 * read and ask for no key, no account and no money: the videos from Bing's video search, the pictures from the factories' and shops' own pages
 * (Made-in-China, AliExpress, Jumia). One that does not answer is left out; nothing waits for it.
 */

const HEAD = { "User-Agent": "Mozilla/5.0 (compatible; product-reader/1.0)", "Accept-Language": "en,ar;q=0.8" };
const read = (url: string) => fetch(url, { headers: HEAD, signal: AbortSignal.timeout(12_000) }).then(r => r.status === 200 ? r.text() : "").catch(() => "");
const clean = (s: string) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, "\"").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
/** How much of what was asked its title says. */
const nearTo = (asked: string) => { const w = [...wordsOf(asked)]; return (title: string) => { const t = wordsOf(title), p = plain(title); return w.length ? w.filter(x => t.has(x) || p.includes(x)).length / w.length : 0; }; };

const VIDEO: [Video["site"], RegExp][] = [
    ["tiktok", /^https:\/\/(?:www\.|m\.)?tiktok\.com\/@[^/]+\/video\/\d+/i], ["instagram", /^https:\/\/(?:www\.)?instagram\.com\/(?:[^/]+\/)?(?:reel|reels|p)\/[\w-]+/i],
];
const many = (s: string | undefined) => { const m = s?.match(/([\d.,]+)\s*([KMB])?/i); return m ? Math.round(Number(m[1].replace(/,/g, "")) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2]?.toLowerCase() || ""] || 1)) || null : null; };
/** «Best strainer from TikTok · Duration:  1 minutes 5 seconds  · 3.9K views · uploaded on 10 months ago · uploaded by …» */
export function videosOfPage(html: string): Video[] {
    const out = new Map<string, Video>();
    for (const [, meta, label] of html.matchAll(/mmeta="([^"]+)"[^>]*>\s*<a aria-label="([^"]*)"/g)) {
        let m: { murl?: string; turl?: string };
        try { m = JSON.parse(clean(meta)); } catch { continue; }
        const hit = VIDEO.map(([site, re]) => ({ site, url: m.murl?.match(re)?.[0] })).find(h => h.url);
        if (!hit || out.has(hit.url!)) continue;
        const say = clean(label), secs = say.match(/Duration:\s*(?:(\d+) hours?)?\s*(?:(\d+) minutes?)?\s*(?:(\d+) seconds?)?/), long = secs ? Number(secs[1] || 0) * 3600 + Number(secs[2] || 0) * 60 + Number(secs[3] || 0) : 0;
        out.set(hit.url!, {
            url: hit.url!, site: hit.site, title: say.split(/ from \S+ · | · Duration/)[0].replace(/^.*? on Instagram:?\s*["“]?/, "").replace(/["”]\s*$/, "").replace(/(?:#+[^\s#]+\s*)+$/u, "").replace(/\s+/g, " ").trim().slice(0, 110),
            thumb: m.turl?.replace(/&[WH]=\d+/g, "").replace(/$/, "&w=240") || null, secs: long || null, views: many(say.match(/([\d.,]+\s*[KMB]?) views/i)?.[1]),
        });
    }
    return [...out.values()];
}
const videoPage = (q: string) => read(`https://www.bing.com/videos/search?q=${encodeURIComponent(q)}`).then(h => ({ ok: !!h, list: videosOfPage(h) }));

/** The two sites in turn, so that neither hides the other. */
const mixed = (l: Video[], most: number) => { const of = (s: Video["site"]) => l.filter(v => v.site === s), a = of("tiktok"), b = of("instagram"), out: Video[] = []; for (let i = 0; out.length < most && (a[i] || b[i]); i++) out.push(...[a[i], b[i]].filter(Boolean)); return out.slice(0, most); };
/**
 * Of a thing, from TikTok and Instagram: those whose title says it first, long lessons last. The open search knows little of
 * Instagram; `deep` asks Instagram itself when it brought few (for videos somebody asked for). Null: nothing answered.
 */
export async function videosOf(name: string, en?: string | null, o: { most?: number; deep?: string } = {}): Promise<Video[] | null> {
    const most = o.most ?? 16, asks = [en && `${en} tiktok`, `${name} تيك توك`, `${en || name} instagram`, `${en || name} on Instagram`, o.deep && en && `${en} tiktok shop`].filter((q): q is string => !!q), got = await Promise.all(asks.map(videoPage));
    const all = new Map(got.flatMap(g => g.list).map(v => [v.url, v])), nearAr = nearTo(name), nearEn = nearTo(en || name), near = (v: Video) => Math.max(nearAr(v.title), nearEn(v.title));
    const few = [...all.values()].filter(v => v.site === "instagram" && near(v) >= 0.34).length < 6, reels = o.deep && few ? await reelsOf(en || name, o.deep) : [], asked = new Set(reels.map(v => v.url.split("/")[4]));
    if (!all.size && !reels.length) return got.every(g => !g.ok) ? null : [];
    for (const v of all.values()) if (v.site === "instagram" && asked.has(v.url.split("/")[4])) all.delete(v.url);
    const score = (v: Video) => Math.min(near(v), 0.75) * 2 + ((v.secs || 60) <= 90 ? 0.4 : (v.secs || 0) > 360 ? -1 : 0) + Math.min(1, Math.log10((v.views || 0) + 1) / 7) * 1.5;
    const good = [...all.values()].sort((a, b) => score(b) - score(a)), sure = good.filter(v => near(v) >= 0.34);
    return mixed([...(sure.length >= 4 ? sure : good), ...reels], most);
}
/** What people watch about a subject, the most watched first. */
export async function trendingVideos(q: string, most = 14): Promise<Video[] | null> {
    const got = await Promise.all([`${q} tiktok`, `${q} tiktok made me buy it ${new Date().getFullYear()}`, `${q} instagram reel`].map(videoPage));
    if (got.every(g => !g.ok)) return null;
    return [...new Map(got.flatMap(g => g.list).map(v => [v.url, v])).values()].filter(v => v.title && (v.secs || 0) < 600).sort((a, b) => (b.views || 0) - (a.views || 0)).slice(0, most);
}

// --------------------------------------------------------------------------- pictures, and who sells it for how much

export function madeInChina(html: string): Photo[] {
    const film = new Set([...html.matchAll(/class="has-video-icon"\s+href="([^"#]+)/g)].map(m => m[1])), out: Photo[] = [];
    for (const m of html.matchAll(/<img[^>]*?\bdata-original="(https:\/\/image\.made-in-china\.com\/[^"]+)"[^>]*>/g)) {
        const page = [...html.slice(Math.max(0, m.index - 2500), m.index).matchAll(/href="(https:\/\/[^"]+\.made-in-china\.com\/product\/[^"#]+)/g)].at(-1)?.[1], alt = m[0].match(/\salt="([^"]*)"/)?.[1];
        if (page && alt && !out.some(p => p.page === page)) out.push({ url: m[1], page, site: "Made-in-China", title: clean(alt).slice(0, 110), ...(film.has(page) ? { film: true } : {}) });
    }
    return out;
}
/** The array that starts at `from`, read to its own closing bracket. */
function arrayAt(s: string, from: number): unknown[] {
    let deep = 0, quote = false;
    for (let i = from; i < s.length; i++) {
        const c = s[i];
        if (quote) { if (c === "\\") i++; else if (c === "\"") quote = false; } else if (c === "\"") quote = true; else if (c === "[" || c === "{") deep++; else if ((c === "]" || c === "}") && --deep === 0) { try { return JSON.parse(s.slice(from, i + 1)); } catch { return []; } }
    }
    return [];
}
export function aliExpress(html: string): Photo[] {
    const mark = '"itemList":{"content":[', at = html.indexOf(mark);
    if (at < 0) return [];
    return (arrayAt(html, at + mark.length - 1) as { productId?: string; image?: { imgUrl?: string }; title?: { displayTitle?: string } }[]).flatMap((p): Photo[] => p.productId && p.image?.imgUrl ? [{ url: p.image.imgUrl.replace(/^\/\//, "https://"), page: `https://www.aliexpress.com/item/${p.productId}.html`, site: "AliExpress", title: String(p.title?.displayTitle || "").slice(0, 110) }] : []);
}
export interface Offered { name: string; url: string; picture: string | null; price: number | null; was: number | null; /** How many people rated it. */ rated: number }
export function jumia(html: string): Offered[] {
    const m = html.match(/window\.__STORE__\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
    if (!m) return [];
    try {
        const n = (v: unknown) => Number(String(v ?? "").replace(/[^\d.]/g, "")) || null;
        return ((JSON.parse(m[1]).products || []) as { displayName?: string; name?: string; url?: string; image?: string; prices?: { rawPrice?: string; oldPrice?: string }; rating?: { totalRatings?: number } }[])
            .flatMap(p => p.url && p.name ? [{ name: (p.displayName || p.name).slice(0, 110), url: `https://www.jumia.com.eg${p.url.split("?")[0]}`, picture: p.image || null, price: n(p.prices?.rawPrice), was: n(p.prices?.oldPrice), rated: p.rating?.totalRatings || 0 }] : []);
    } catch { return []; }
}
export const onJumia = (words: string): Promise<Offered[]> => read(`https://www.jumia.com.eg/ar/catalog/?q=${encodeURIComponent(words)}`).then(jumia);

/** From the factories, AliExpress and Jumia: those whose title says the thing, a few of each in turn. */
export async function picturesOf(name: string, en?: string | null, most = 18): Promise<Photo[]> {
    const q = (en || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim(), near = [nearTo(q), nearTo(name)];
    const lists = await Promise.all([
        q ? read(`https://www.made-in-china.com/products-search/hot-china-products/${encodeURIComponent(q.replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/ /g, "_"))}.html`).then(madeInChina) : [],
        q ? read(`https://www.aliexpress.com/w/wholesale-${encodeURIComponent(q.replace(/ /g, "-"))}.html`).then(aliExpress) : [],
        onJumia(name).then(l => l.map((p): Photo => ({ url: p.picture || "", page: p.url, site: "جوميا", title: p.name }))),
    ]);
    // AliExpress answers in the reader's language: its own order is trusted.
    const good = lists.map((l, i) => l.filter(p => p.url && (i === 1 || Math.max(...near.map(f => f(p.title))) >= (i === 2 ? 0.7 : 0.5))).filter((p, k, all) => all.findIndex(o => o.url === p.url) === k)), out: Photo[] = [];
    for (let i = 0; out.length < most && good.some(l => l[i]); i++) for (const l of good) if (l[i] && out.length < most) out.push(l[i]);
    return out;
}
