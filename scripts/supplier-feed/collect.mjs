#!/usr/bin/env node
/**
 * «منتجات الموردين», step 1 of 3 (run by the twice-a-day task, TASK.md):
 * the new posts of the suppliers' public Telegram channels (channels.json),
 * read from each channel's public page (t.me/s/<name>: no account, no bot),
 * turned into products: a supplier posts a product's pictures (or a video)
 * one by one and then its text, so the pictures since the last text are that
 * product's. Some post the pictures an hour or more before the text.
 *
 * Writes ~/.zuha-supplier-feed/runs/<stamp>/pending.json and the pictures
 * beside it (for Claude to look at), with what Zuha's numbers say about each
 * price (rules.md), and the catalog products closest to each one: ours and the
 * EasyOrders store's (catalog.mjs), with a picture sheet to compare. Writes
 * nothing to the database. The channel state moves on in publish.mjs only.
 * A product judged before (supplier_feed) is not collected again.
 * Also lists the best products judged in the last 3 days and not sent
 * (`backfill_candidates`), for a run with fewer than 10 new ones.
 *
 *   node scripts/supplier-feed/collect.mjs                   new posts since the last run
 *   node scripts/supplier-feed/collect.mjs --hours 48        first run: how far back to look
 *   node scripts/supplier-feed/collect.mjs --hours 48 --fresh  the last 48 hours again, past the
 *                                                            saved position (what was judged is skipped)
 */

import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { pricing } from "./pricing.mjs";
import { loadCatalog, matchCatalog, catalogPicture, compareSheet } from "./catalog.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const HOME = path.join(os.homedir(), ".zuha-supplier-feed");
const STATE = path.join(HOME, "state.json");
const ZUHA = "96e0b0f1-2a87-4b2d-90ba-cc5e9d9ce363";
const args = process.argv.slice(2);
const FIRST_HOURS = Number(args[args.indexOf("--hours") + 1]) || 36;
const FRESH = args.includes("--fresh");
// A busy channel posts 150 messages in two hours (a product is 8–15 of them):
// read back as far as the last run, up to 1,200 messages a channel.
const MAX_PAGES = 60;
// Pictures on their own before a text are its pictures: up to 6 hours before it,
// or 30 minutes when the text came with its own pictures (an album).
const PICTURES_BEFORE_MIN = 6 * 60, PICTURES_BEFORE_ALBUM_MIN = 30;
const MAX_PICTURES = 4;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------------------
const env = Object.fromEntries(fs.readFileSync(path.join(here, "../../.env.local"), "utf8").split("\n")
    .filter(l => l.includes("=")).map(l => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")]; }));
async function db(pathAndQuery) {
    const out = [];
    for (let from = 0; ; from += 1000) {
        const r = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${pathAndQuery}`, {
            headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, Range: `${from}-${from + 999}` },
        });
        if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
        const rows = await r.json(); out.push(...rows);
        if (rows.length < 1000) return out;
    }
}

const unescape = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
const digits = s => s.replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

/** One page of a channel: its messages, oldest first. A video counts by its cover picture. */
function parsePage(html, username) {
    // Service messages (pinned, deleted) are not posts.
    const blocks = html.split('<div class="tgme_widget_message_wrap').slice(1).filter(b => !/service_message|message_deleted/.test(b));
    return blocks.map(b => {
        const id = Number((b.match(/data-post="[^/"]+\/(\d+)"/) || [])[1]);
        const date = (b.match(/<time datetime="([^"]+)"/) || [])[1] || null;
        const photos = [...b.matchAll(/tgme_widget_message_photo_wrap[^>]*background-image:url\('([^']+)'\)/g)].map(m => m[1]);
        const thumbs = [...b.matchAll(/tgme_widget_message_video_thumb"[^>]*background-image:url\('([^']+)'\)/g)].map(m => m[1]);
        const t = b.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
        const text = t ? unescape(t[1].replace(/<br\s*\/?>/g, "\n").replace(/<[^>]+>/g, "")).trim() : "";
        const video = /tgme_widget_message_video/.test(b);
        return { id, date, photos, thumbs, text, video, url: `https://t.me/${username}/${id}` };
    }).filter(m => m.id);
}

async function fetchChannel(username, afterId, notBefore) {
    let url = `https://t.me/s/${username}`, all = [], complete = false;
    for (let page = 0; page < MAX_PAGES; page++) {
        const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (Macintosh)" }, signal: AbortSignal.timeout(20000) });
        if (!res.ok) throw new Error(`${username}: ${res.status}`);
        const msgs = parsePage(await res.text(), username);
        if (!msgs.length) { complete = true; break; }
        all = [...msgs, ...all];
        const oldest = msgs[0];
        if (afterId ? oldest.id <= afterId : Date.parse(oldest.date) < notBefore) { complete = true; break; }
        url = `https://t.me/s/${username}?before=${oldest.id}`;
        await sleep(250);
    }
    const seen = new Set();
    const msgs = all.filter(m => !seen.has(m.id) && seen.add(m.id)).sort((a, b) => a.id - b.id)
        .filter(m => (afterId ? m.id > afterId : Date.parse(m.date) >= notBefore));
    return { msgs, complete };
}

/**
 * Pictures (and videos) posted on their own, then the text: one product. The
 * product's pictures are the ones since the last text, real pictures before
 * video covers; a text that came with its own pictures (an album) shows those first.
 */
function toProducts(msgs) {
    const products = [];
    let media = [];
    let lastTextId = null;
    for (const m of msgs) {
        if (m.text) {
            const own = m.photos.length > 0;
            const window = (own ? PICTURES_BEFORE_ALBUM_MIN : PICTURES_BEFORE_MIN) * 60_000;
            const near = media.filter(p => Date.parse(m.date) - Date.parse(p.date) <= window);
            const posts = own ? [m, ...near] : [...near, m];
            const photos = [...posts.flatMap(p => p.photos), ...posts.flatMap(p => p.thumbs)].slice(0, MAX_PICTURES);
            products.push({
                text_post: m.id, posts: [...near.map(p => p.id), m.id], posted_at: m.date, url: m.url, text: m.text, photos,
                video: posts.some(p => p.video), video_cover_only: photos.length > 0 && !posts.some(p => p.photos.length),
            });
            media = []; lastTextId = m.id;
        } else if (m.photos.length || m.thumbs.length) media.push(m);
    }
    // Pictures still waiting for their text: next run. The state stops before them.
    return { products, lastTextId };
}

/** The supplier's price in the text: «السعر 120»، «بسعر الجملة 185ج»، «فقطط بسعرر 125ج»، «149 جنيه»، «ب 49». */
function costGuess(text) {
    const t = digits(text);
    const m = t.match(/(?:س+ع+ر+|الثمن|price)[^\d\n]{0,15}(\d{2,5})/i)
        || t.match(/(\d{2,5})\s*(?:ج(?![ء-ي])|جنيه|جم|LE\b|EGP\b|ج\.م)/i)
        || t.match(/(?:^|\s)ب\s*(\d{2,5})(?!\d)/);
    return m ? Number(m[1]) : null;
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
const channels = JSON.parse(fs.readFileSync(path.join(here, "channels.json"), "utf8"));
fs.mkdirSync(HOME, { recursive: true });
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : {};
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const runDir = path.join(HOME, "runs", stamp);
const pictures = path.join(HOME, "catalog-img");
for (const d of [path.join(runDir, "img"), path.join(runDir, "compare"), pictures]) fs.mkdirSync(d, { recursive: true });

const since3 = new Date(Date.now() - 3 * 86_400_000).toISOString();
const since30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
const [catalog, earlier, judged] = await Promise.all([
    loadCatalog({ db, ZUHA, cacheFile: path.join(HOME, "easyorders.json") }),
    // Judged in the last 3 days, worth sending, not sent: to fill a run short of 10 (rules.md).
    db(`supplier_feed?select=key,vendor,verdict,score,name,sku,price,cost&business_id=eq.${ZUHA}&status=eq.skipped&verdict=in.(winner,maybe,addon)&message=not.is.null&created_at=gte.${since3}&order=score.desc.nullslast&limit=20`).catch(() => []),
    db(`supplier_feed?select=key&business_id=eq.${ZUHA}&created_at=gte.${since30}`).then(rows => new Set(rows.map(r => r.key))).catch(() => new Set()),
]);
const notBefore = Date.now() - FIRST_HOURS * 3_600_000;
const out = [], cursors = {}, errors = [...catalog.errors], skipped = { judged: 0 };
for (const ch of channels) {
    try {
        const after = FRESH ? null : state[ch.username]?.last_text_post || null;
        const { msgs, complete } = await fetchChannel(ch.username, after, notBefore);
        if (!complete) errors.push(`${ch.username}: more than ${MAX_PAGES} pages since the last run; the oldest were left`);
        const { products: found, lastTextId } = toProducts(msgs);
        cursors[ch.username] = Math.max(lastTextId || 0, state[ch.username]?.last_text_post || 0) || null;
        for (const p of found) {
            const key = `${ch.username}/${p.text_post}`;
            if (judged.has(key)) { skipped.judged++; continue; }
            const local = (await Promise.all(p.photos.map((u, i) => download(u, path.join(runDir, "img", `${ch.username}_${p.text_post}_${i + 1}.jpg`))))).filter(Boolean);
            const cost = costGuess(p.text);
            // What we already sell that looks closest, with its picture (rules.md, rule 5).
            const matches = matchCatalog(catalog, p.text, cost).map((m, i) => ({ n: i + 1, ...m }));
            for (const m of matches.slice(0, 3)) m.image_local = await catalogPicture(m.image_url, pictures);
            const sheet = matches.length ? await compareSheet(local[0], matches, path.join(runDir, "compare", `${ch.username}_${p.text_post}.jpg`)) : null;
            out.push({ key, channel: ch.username, vendor: ch.vendor, ...p, local_photos: local, cost_guess: cost, pricing: pricing(cost), catalog_matches: matches, compare_sheet: sheet });
        }
    } catch (e) { errors.push(`${ch.username}: ${String(e).slice(0, 120)}`); }
}

// Every catalog name, for a search the matches missed: SKU | name | Arabic name | store title.
const catalogFile = path.join(runDir, "catalog.txt");
fs.writeFileSync(catalogFile, catalog.items.map(i => [i.skus.join(",") || "-", i.name, i.name_ar, i.cost ? `cost ${i.cost}` : ""].join(" | ")).join("\n"));

const pending = {
    created_at: new Date().toISOString(), run_dir: runDir,
    products: out,
    cursors,
    backfill_candidates: earlier,
    catalog: { skus: catalog.skus, file: catalogFile, counts: catalog.counts },
    errors,
};
fs.writeFileSync(path.join(runDir, "pending.json"), JSON.stringify(pending, null, 2));
console.log(JSON.stringify({
    run_dir: runDir, products: out.length, with_photos: out.filter(p => p.photos.length).length, with_cost: out.filter(p => p.cost_guess).length,
    with_catalog_match: out.filter(p => p.catalog_matches.length).length, judged_before: skipped.judged, catalog: catalog.counts, errors,
}, null, 2));
