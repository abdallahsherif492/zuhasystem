#!/usr/bin/env node
/**
 * «إعلانات المنافسين», step 1 of 2 (run by the daily task, TASK.md): what
 * Zuha's competitors in Egypt advertise on Meta now, from the Ad Library.
 *
 * Meta's Ad Library API returns ordinary (non-political) ads only for Europe,
 * and its page refuses scripts, so the ads come from Apify's Ad Library
 * scraper (apify/facebook-ads-scraper, paid per ad: competitors.json keeps
 * the numbers small). APIFY_TOKEN: .env.local or the cloud environment.
 *
 * For each competitor in competitors.json (its Facebook page, or a search
 * word), and one discovery search a run (new competitors), the active ads in
 * Egypt with how long each has run, how many copies of it run (a product a
 * page scales), the product's price on the landing page (the store's own
 * product feed: Shopify, WooCommerce, or the page's product data), and the
 * catalog products closest to it (scripts/supplier-feed/catalog.mjs) with
 * our price, so the task can say «we sell it and they are cheaper».
 *
 * Writes ~/.zuha-competitor-ads/runs/<stamp>/pending.json and the ads'
 * pictures beside it. Writes nothing to the database. An ad judged before
 * (supplier_feed key "ads/<ad id>") is not collected again.
 *
 *   node scripts/competitor-ads/collect.mjs
 *   node scripts/competitor-ads/collect.mjs --no-discovery     the known competitors only
 *   node scripts/competitor-ads/collect.mjs --search "منظم"     this discovery search instead of today's
 */

import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { env, db, ZUHA } from "../supplier-feed/env.mjs";
import { loadCatalog, matchCatalog, catalogPicture, compareSheet } from "../supplier-feed/catalog.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const HOME = path.join(os.homedir(), ".zuha-competitor-ads");
const ACTOR = "apify~facebook-ads-scraper";
const DAY = 86_400_000;
const args = process.argv.slice(2);
const NO_DISCOVERY = args.includes("--no-discovery");
const SEARCH = args.includes("--search") ? args[args.indexOf("--search") + 1] : null;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";

const config = JSON.parse(fs.readFileSync(path.join(here, "competitors.json"), "utf8"));
if (!env.APIFY_TOKEN) {
    console.log(JSON.stringify({ error: "APIFY_TOKEN is missing (.env.local, or the cloud environment's variables): no ads can be read." }));
    process.exit(3);
}

const library = (q, extra = "") => `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=EG&media_type=all${extra}&q=${encodeURIComponent(q)}&search_type=keyword_unordered`;

/** One Apify run, its ads, tried twice (Facebook sometimes times out behind Apify's proxy). Errors come back as a string, never thrown. */
async function scrape(url, limit) {
    const first = await scrapeOnce(url, limit);
    return first.error ? scrapeOnce(url, limit) : first;
}
async function scrapeOnce(url, limit) {
    try {
        const res = await fetch(`https://api.apify.com/v2/acts/${ACTOR}/run-sync-get-dataset-items?timeout=240&clean=true`, {
            method: "POST",
            headers: { Authorization: `Bearer ${env.APIFY_TOKEN}`, "Content-Type": "application/json" },
            // The most-seen ads first: the ones a page spends on now (the default order is the oldest first: brand ads from last year).
            body: JSON.stringify({ startUrls: [{ url }], resultsLimit: limit, activeStatus: "active", sorting: "total_impressions" }),
            signal: AbortSignal.timeout(300_000),
        });
        const body = await res.text();
        if (!res.ok) return { error: `Apify ${res.status}: ${body.slice(0, 200)}` };
        const items = JSON.parse(body);
        return { items: Array.isArray(items) ? items : [] };
    } catch (e) { return { error: `Apify: ${String(e).slice(0, 200)}` }; }
}

// The scraper's fields have been camelCase and snake_case over time: either is read.
const pick = (o, ...keys) => { for (const k of keys) { const v = k.split(".").reduce((a, p) => (a == null ? a : a[p]), o); if (v != null && v !== "") return v; } return null; };
const toDate = v => (v == null ? null : typeof v === "number" ? new Date(v < 1e12 ? v * 1000 : v) : new Date(v));

function normalizeAd(it, source) {
    const s = it.snapshot || {};
    const cards = s.cards || [];
    const images = [...(s.images || []).map(i => i.original_image_url || i.originalImageUrl || i.resized_image_url || i.resizedImageUrl),
        ...cards.map(c => c.original_image_url || c.originalImageUrl || c.video_preview_image_url || c.videoPreviewImageUrl),
        ...(s.videos || []).map(v => v.video_preview_image_url || v.videoPreviewImageUrl)].filter(Boolean);
    const id = String(pick(it, "ad_archive_id", "adArchiveID", "adArchiveId", "adid", "id") || "");
    const start = toDate(pick(it, "start_date", "startDate", "start_date_formatted", "startDateFormatted"));
    const bodyText = pick(s, "body.text", "body.markup.__html", "body") || cards.map(c => c.body).filter(Boolean)[0] || "";
    return {
        id, source,
        page_name: pick(it, "page_name", "pageName", "snapshot.page_name") || s.page_name || null,
        page_id: String(pick(it, "page_id", "pageID", "pageId", "snapshot.page_id") || ""),
        page_url: pick(s, "page_profile_uri", "pageProfileUri") || null,
        started: start && !isNaN(start) ? start.toISOString().slice(0, 10) : null,
        days_running: start && !isNaN(start) ? Math.max(0, Math.round((Date.now() - start) / DAY)) : null,
        active: pick(it, "is_active", "isActive") ?? true,
        copies: Number(pick(it, "collation_count", "collationCount") || 1),
        platforms: pick(it, "publisher_platform", "publisherPlatform") || [],
        title: pick(s, "title") || cards.map(c => c.title).filter(Boolean)[0] || null,
        text: typeof bodyText === "string" ? bodyText.replace(/<[^>]+>/g, " ").trim() : "",
        link: pick(s, "link_url", "linkUrl") || cards.map(c => c.link_url || c.linkUrl).filter(Boolean)[0] || null,
        cta: pick(s, "cta_text", "ctaText") || null,
        images: [...new Set(images)].slice(0, 3),
        library_url: id ? `https://www.facebook.com/ads/library/?id=${id}` : null,
    };
}

// ---------------------------------------------------------------------------
// The product's price on the competitor's own site.
const num = v => { const n = Number(String(v ?? "").replace(/[^\d.]/g, "")); return Number.isFinite(n) && n > 0 ? n : null; };
async function get(url, json = true) {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: json ? "application/json" : "text/html" }, signal: AbortSignal.timeout(20000), redirect: "follow" });
    if (!r.ok) throw new Error(String(r.status));
    return json ? r.json() : { html: await r.text(), url: r.url };
}

/** { price, was, title, url } from the landing page, or null. Never throws. */
async function siteProduct(link) {
    if (!link) return null;
    let u;
    try { u = new URL(link); } catch { return null; }
    if (/facebook\.com|fb\.me|instagram\.com|wa\.me|whatsapp\.com|m\.me/.test(u.hostname)) return null;
    const out = (price, was, title, url) => (price ? { price: Math.round(price), was: was && was > price ? Math.round(was) : null, title: title || null, url } : null);
    try {
        const shop = u.pathname.match(/\/products\/([^/?#]+)/);
        if (shop) {
            const p = await get(`${u.origin}/products/${shop[1]}.js`);
            const v = (p.variants || [])[0] || {};
            return out((v.price ?? p.price) / 100, (v.compare_at_price ?? p.compare_at_price) / 100, p.title, `${u.origin}/products/${shop[1]}`);
        }
        const woo = u.pathname.match(/\/product\/([^/?#]+)/);
        if (woo) {
            const [p] = await get(`${u.origin}/wp-json/wc/store/v1/products?slug=${woo[1]}`);
            if (p) { const d = 10 ** (p.prices.currency_minor_unit || 0); return out(p.prices.price / d, p.prices.regular_price / d, p.name, p.permalink); }
        }
    } catch { /* the page itself, below */ }
    try {
        const { html, url } = await get(link, false);
        const ld = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join(" ");
        const price = num((ld.match(/"price"\s*:\s*"?([\d.,]+)/) || [])[1])
            || num((html.match(/(?:product:price:amount|og:price:amount)"\s+content="([\d.,]+)/) || [])[1]);
        const title = (html.match(/<meta[^>]+og:title"\s+content="([^"]+)/) || [])[1] || null;
        return out(price, null, title, url);
    } catch { return null; }
}

async function download(url, file) {
    try {
        const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
        if (!r.ok) return null;
        fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
        return file;
    } catch { return null; }
}

// ---------------------------------------------------------------------------
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const runDir = path.join(HOME, "runs", stamp);
const pictures = path.join(HOME, "catalog-img");
for (const d of [path.join(runDir, "img"), path.join(runDir, "compare"), pictures]) fs.mkdirSync(d, { recursive: true });

const since60 = new Date(Date.now() - 60 * DAY).toISOString();
const [catalog, judged] = await Promise.all([
    loadCatalog({ db, ZUHA, cacheFile: path.join(os.homedir(), ".zuha-supplier-feed", "easyorders.json") }),
    db(`supplier_feed?select=key&business_id=eq.${ZUHA}&key=like.ads/*&created_at=gte.${since60}`).then(r => new Set(r.map(x => x.key))).catch(() => new Set()),
]);

// What to read: every competitor, and one discovery search (in turn, by the day).
const day = Math.floor(Date.now() / DAY);
const discovery = NO_DISCOVERY ? null : SEARCH || (config.discovery || [])[day % Math.max(1, (config.discovery || []).length)] || null;
const sources = [
    ...config.competitors.map(c => ({ kind: "competitor", name: c.name, url: c.facebook || library(c.search || c.name), limit: config.ads_per_page || 15 })),
    ...(discovery ? [{ kind: "discovery", name: discovery, url: library(discovery), limit: config.ads_per_search || 15 }] : []),
];
const results = await Promise.all(sources.map(s => scrape(s.url, s.limit)));
const errors = [...catalog.errors];
const ads = [];
results.forEach((r, i) => {
    if (r.error) { errors.push(`${sources[i].name}: ${r.error}`); return; }
    for (const it of r.items) {
        const ad = normalizeAd(it, sources[i]);
        if (ad.id && !ads.some(a => a.id === ad.id)) ads.push(ad);
    }
});

// The same landing page from one page: one product with several ads (a product the page scales).
const groupKey = a => `${a.page_id || a.page_name}|${(a.link || a.title || a.text.slice(0, 60)).split("?")[0]}`;
const groups = new Map();
for (const a of ads) { const k = groupKey(a); groups.set(k, [...(groups.get(k) || []), a]); }

const known = new Set(config.competitors.map(c => c.name.toLowerCase()));
const out = [];
let skippedJudged = 0;
for (const [, list] of groups) {
    // The longest-running ad speaks for the product; the others count as copies.
    list.sort((a, b) => (b.days_running ?? -1) - (a.days_running ?? -1));
    const ad = list[0];
    const key = `ads/${ad.id}`;
    if (judged.has(key) || list.some(a => judged.has(`ads/${a.id}`))) { skippedJudged++; continue; }
    const local = (await Promise.all(ad.images.map((u, i) => download(u, path.join(runDir, "img", `${ad.id}_${i + 1}.jpg`))))).filter(Boolean);
    const site = await siteProduct(ad.link);
    const words = [site?.title, ad.title, ad.text].filter(Boolean).join(" \n");
    const matches = matchCatalog(catalog, words, null).map((m, i) => ({ n: i + 1, ...m }));
    for (const m of matches.slice(0, 3)) m.image_local = await catalogPicture(m.image_url, pictures);
    const sheet = matches.length && local[0] ? await compareSheet(local[0], matches, path.join(runDir, "compare", `${ad.id}.jpg`)) : null;
    out.push({
        key, ad_id: ad.id, source: ad.source.kind, search: ad.source.kind === "discovery" ? ad.source.name : null,
        competitor: ad.source.kind === "competitor" ? ad.source.name : ad.page_name,
        known_competitor: ad.source.kind === "competitor" || known.has(String(ad.page_name || "").toLowerCase()),
        page_name: ad.page_name, page_url: ad.page_url, started: ad.started, days_running: ad.days_running,
        ads_for_product: list.length + list.reduce((n, a) => n + Math.max(0, a.copies - 1), 0),
        other_ads: list.slice(1).map(a => ({ id: a.id, started: a.started, library_url: a.library_url })),
        // A catalog ad («{{product.name}}») or one to the home page or a collection: no one product to judge.
        catalog_ad: /\{\{/.test(`${ad.title} ${ad.text}`) || (!!ad.link && /^\/?$|\/collections\//.test(new URL(ad.link, "https://x").pathname)),
        platforms: ad.platforms, title: ad.title, text: ad.text.slice(0, 1500), cta: ad.cta, link: ad.link,
        site, library_url: ad.library_url, photos: ad.images, local_photos: local,
        catalog_matches: matches, compare_sheet: sheet,
    });
}
out.sort((a, b) => (b.days_running ?? -1) - (a.days_running ?? -1));

const catalogFile = path.join(runDir, "catalog.txt");
fs.writeFileSync(catalogFile, catalog.items.map(i => [i.skus.join(",") || "-", i.name, i.name_ar, i.cost ? `cost ${i.cost}` : ""].join(" | ")).join("\n"));
const pending = {
    created_at: new Date().toISOString(), run_dir: runDir, discovery, sources: sources.map(s => ({ kind: s.kind, name: s.name, url: s.url })),
    ads: out, catalog: { skus: catalog.skus, file: catalogFile, counts: catalog.counts }, errors,
};
fs.writeFileSync(path.join(runDir, "pending.json"), JSON.stringify(pending, null, 2));
console.log(JSON.stringify({
    run_dir: runDir, ads_read: ads.length, products: out.length, judged_before: skippedJudged, discovery,
    with_site_price: out.filter(a => a.site?.price).length, with_catalog_match: out.filter(a => a.catalog_matches.length).length,
    running_14_days: out.filter(a => (a.days_running ?? 0) >= 14).length, errors,
}, null, 2));
