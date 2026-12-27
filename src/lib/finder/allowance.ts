import { admin } from "@/lib/whatsapp/server";
import { openPicture, smallCopy } from "./photos";
import type { Video } from "./talk";

/**
 * What only Apify reads: Instagram's reels, and what pages call the thing in a picture (Google Lens). It gives an allowance
 * every month for nothing and has no card to charge: used up, these simply bring nothing until the month turns, and the
 * open pages (media.ts) go on without them. A part of it is always left for the ad library, which has no other way.
 */

const FOR_ADS = 1;
const ask = (path: string, init?: RequestInit) => fetch(`https://api.apify.com/v2/${path}`, { ...init, headers: { Authorization: `Bearer ${process.env.APIFY_TOKEN}`, "Content-Type": "application/json" } });
let left: { usd: number; at: number } | null = null;
async function some(): Promise<boolean> {
    if (!process.env.APIFY_TOKEN) return false;
    if (!left || Date.now() - left.at > 10 * 60_000) {
        const d = await ask("users/me/limits", { signal: AbortSignal.timeout(6000) }).then(r => r.ok ? r.json() : null).catch(() => null) as { data?: { limits?: { maxMonthlyUsageUsd?: number }; current?: { monthlyUsageUsd?: number } } } | null;
        left = { usd: d?.data ? (d.data.limits?.maxMonthlyUsageUsd || 0) - (d.data.current?.monthlyUsageUsd || 0) : 0, at: Date.now() };
    }
    return left.usd > FOR_ADS;
}

type Reel = { url?: string; shortCode?: string; caption?: string; ownerUsername?: string; videoPlayCount?: number; videoViewCount?: number; videoDuration?: number; displayUrl?: string };
/** Reels about a thing, by words. Instagram shows its pictures to nobody else, so a small copy of each is kept. */
export async function reelsOf(words: string, business: string, most = 8): Promise<Video[]> {
    if (!words || !await some()) return [];
    const res = await ask(`acts/apify~instagram-hashtag-scraper/run-sync-get-dataset-items?timeout=38&maxItems=${most}&maxTotalChargeUsd=0.05`, { method: "POST", body: JSON.stringify({ hashtags: [words], keywordSearch: true, resultsType: "reels", resultsLimit: most }), signal: AbortSignal.timeout(40_000) }).catch(() => null);
    if (!res?.ok) return [];
    const list = (await res.json().catch(() => []) as Reel[]).filter(r => /^https:\/\/www\.instagram\.com\/(?:p|reel)\/[\w-]+/.test(r.url || "") && (r.videoPlayCount || r.videoViewCount || r.videoDuration)), bucket = admin.storage.from("new-products");
    return Promise.all(list.map(async (r): Promise<Video> => {
        const picture = r.displayUrl ? await openPicture(r.displayUrl) : null, small = picture && await smallCopy(picture, 240), path = `${business}/reels/${r.shortCode || r.url!.split("/")[4]}.webp`;
        const kept = small && !(await bucket.upload(path, small, { contentType: "image/webp", cacheControl: "31536000", upsert: true })).error ? bucket.getPublicUrl(path).data.publicUrl : null;
        return { url: r.url!, site: "instagram", title: String(r.caption || "").replace(/#\S+/g, "").replace(/\s+/g, " ").trim().slice(0, 110) || (r.ownerUsername ? `@${r.ownerUsername}` : ""), thumb: kept, secs: r.videoDuration ? Math.round(r.videoDuration) : null, views: r.videoPlayCount || r.videoViewCount || null };
    }));
}

/** What pages call the thing in a picture. */
export async function lensTitles(picture: string): Promise<string[]> {
    if (!/^https:/.test(picture) || !await some()) return [];
    const res = await ask("acts/s-r~google-lens/run-sync-get-dataset-items?timeout=28&maxTotalChargeUsd=0.02", { method: "POST", body: JSON.stringify({ image_urls: [picture], language: "en" }), signal: AbortSignal.timeout(30_000) });
    if (!res.ok) return [];
    const list = await res.json() as { matches?: { title?: string }[] }[];
    return (list[0]?.matches || []).map(m => String(m.title || "").trim()).filter(Boolean).slice(0, 14);
}
