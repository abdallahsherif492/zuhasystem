/**
 * The ads a competitor is running now, from Meta's public ad library. Meta's own API answers for Europe only, so they are
 * read through Apify (its «Facebook Ads Library» reader, about $0.006 an ad, out of the $5 it gives free every month).
 * A reading takes minutes: one step starts it, a later one collects it. Without APIFY_TOKEN everything else still works.
 */

const API = "https://api.apify.com/v2", ACTOR = "apify~facebook-ads-scraper", KEEP = 0.4;
export const adsReady = () => !!process.env.APIFY_TOKEN;
/** What reading one ad costs. */
const AD_PRICE = 0.0058;

async function ask<T>(path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${API}/${path}`, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${process.env.APIFY_TOKEN}`, ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(25_000) });
    if (res.ok) return await res.json() as T;
    throw new Error(res.status === 401 ? "مفتاح Apify مش مظبوط، فإعلانات المنافسين ماتقرتش" : res.status === 402 || res.status === 403 ? "رصيد Apify الشهري خلص، فإعلانات المنافسين هترجع مع الشهر الجديد" : `إعلانات المنافسين ماتقرتش (Apify ${res.status})`);
}
/** How many ads may be read today, so that the month's free money lasts to its end; a little of it is always left alone. */
export async function adsToday(): Promise<number> {
    const { data } = await ask<{ data: { monthlyUsageCycle: { endAt: string }; limits: { maxMonthlyUsageUsd: number }; current: { monthlyUsageUsd: number } } }>("users/me/limits");
    const room = data.limits.maxMonthlyUsageUsd - data.current.monthlyUsageUsd - KEEP, days = Math.max(1, Math.ceil((Date.parse(data.monthlyUsageCycle.endAt) - Date.now()) / 86_400_000));
    return Math.max(0, Math.floor(room / days / AD_PRICE));
}

const LIBRARY = "https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=EG&media_type=all";
export const adLink = (id: string) => `https://www.facebook.com/ads/library/?id=${id}`;
/** Starts reading a page's running ads, or the ads that say some words, the most shown first. Gives the reading's id. A page is known best by its number: some are closed to whoever is not signed in, their ads never. */
export async function startAds(of: { pageId?: string | null; page?: string | null; words?: string | string[] | null }, most: number): Promise<string> {
    const words = [of.words || []].flat(), urls = words.length ? words.map(w => `${LIBRARY}&search_type=keyword_unordered&q=${encodeURIComponent(w)}`) : [of.pageId ? `${LIBRARY}&search_type=page&view_all_page_id=${of.pageId}` : of.page];
    const { data } = await ask<{ data: { id: string } }>(`acts/${ACTOR}/runs?timeout=280&maxItems=${most}`, { startUrls: urls.map(url => ({ url })), resultsLimit: Math.ceil(most / urls.length), activeStatus: "active", sorting: "total_impressions" });
    return data.id;
}

export interface Ad { id: string; page: string; pageId: string | null; pageUrl: string | null; since: string; copies: number; set: string; link: string; title: string; picture: string | null }
type Raw = {
    adArchiveID?: string; adArchiveId?: string; pageName?: string; pageId?: string; pageID?: string; startDate?: number; collationCount?: number | null; collationId?: string | null;
    snapshot?: { pageName?: string; pageProfileUri?: string; linkUrl?: string | null; title?: string | null; body?: { text?: string } | null; images?: Raw2[]; cards?: (Raw2 & { linkUrl?: string; title?: string })[]; videos?: { videoPreviewImageUrl?: string }[] };
};
type Raw2 = { resizedImageUrl?: string; originalImageUrl?: string; videoPreviewImageUrl?: string };

/** The ads that lead to one product; a catalogue ad (its words are {{product.name}}) shows whatever Meta picks. */
export function cleanAds(list: Raw[]): Ad[] {
    return list.flatMap(a => {
        const s = a.snapshot || {}, card = s.cards?.[0], id = a.adArchiveID || a.adArchiveId, link = s.linkUrl || card?.linkUrl || "", title = s.title || card?.title || "";
        if (!id || !a.startDate || !/^https?:/.test(link) || /\{\{/.test(`${title}${s.body?.text || ""}${card?.title || ""}`)) return [];
        const p = s.images?.[0] || card;
        return [{ id, page: (a.pageName || s.pageName || "").trim(), pageId: a.pageId || a.pageID || null, pageUrl: s.pageProfileUri || null, since: new Date(a.startDate * 1000).toISOString().slice(0, 10), copies: Math.max(1, a.collationCount || 1), set: a.collationId || id, link, title, picture: p?.resizedImageUrl || p?.originalImageUrl || p?.videoPreviewImageUrl || s.videos?.[0]?.videoPreviewImageUrl || null }];
    });
}
/** An ad that leads to a chat or a page's front, not to a product: who runs it and what it says. */
export interface ChatAd { id: string; page: string; since: string; copies: number; says: string; picture: string | null }
function chatAds(list: Raw[]): ChatAd[] {
    return list.flatMap(a => {
        const s = a.snapshot || {}, p = s.images?.[0] || s.cards?.[0], id = a.adArchiveID || a.adArchiveId, says = `${s.title || ""}\n${s.body?.text || ""}`.trim();
        return id && a.startDate && says && !/\{\{/.test(says) ? [{ id, page: (a.pageName || s.pageName || "").trim(), since: new Date(a.startDate * 1000).toISOString().slice(0, 10), copies: Math.max(1, a.collationCount || 1), says: says.slice(0, 1500), picture: p?.resizedImageUrl || p?.originalImageUrl || s.videos?.[0]?.videoPreviewImageUrl || null }] : [];
    });
}
/** `read`: how many ads came, those that lead to no product among them. */
export async function collectAds(id: string): Promise<{ state: "going" | "done" | "failed"; ads: Ad[]; chats: ChatAd[]; read: number }> {
    const { data } = await ask<{ data: { status: string; defaultDatasetId: string } }>(`actor-runs/${id}`);
    if (["READY", "RUNNING"].includes(data.status)) return { state: "going", ads: [], chats: [], read: 0 };
    if (data.status !== "SUCCEEDED" && data.status !== "TIMED-OUT") return { state: "failed", ads: [], chats: [], read: 0 };
    const raw = await ask<Raw[]>(`datasets/${data.defaultDatasetId}/items?clean=true&limit=200`);
    return { state: "done", ads: cleanAds(raw), chats: chatAds(raw), read: raw.filter(a => a.adArchiveID || a.adArchiveId).length };
}

export interface AdGroup { link: string; page: string; pageUrl: string | null; ads: number; since: string; id: string; title: string; picture: string | null }
/** The ads of one product together: how many, and since when the oldest has been paid for. */
export function groupAds(ads: Ad[], key: (link: string) => string | null): Map<string, AdGroup> {
    const sets = new Map<string, Map<string, number>>(), out = new Map<string, AdGroup>();
    for (const a of ads) {
        const k = key(a.link);
        if (!k) continue;
        const copies = sets.get(k) || new Map<string, number>(); sets.set(k, copies);
        copies.set(a.set, Math.max(copies.get(a.set) || 0, a.copies));
        const g = out.get(k);
        if (!g) out.set(k, { link: a.link, page: a.page, pageUrl: a.pageUrl, ads: 0, since: a.since, id: a.id, title: a.title, picture: a.picture });
        else if (a.since < g.since) out.set(k, { ...g, since: a.since, id: a.id, picture: g.picture || a.picture });
    }
    for (const [k, g] of out) g.ads = [...sets.get(k)!.values()].reduce((s, n) => s + n, 0);
    return out;
}
